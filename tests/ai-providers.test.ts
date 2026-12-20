import { describe, expect, it } from "vitest";
import { z } from "zod";

import { AI_LIMITS, AI_MODELS } from "@/config/ai-models";
import { AiProviderError, AiUnavailableError, createAiClient, extractJson, type AiLogEvent } from "@/lib/server/ai/providers";
import { ALL_KEYS, fakeProviders, TEST_KEYS, testClientOptions } from "./helpers/fake-ai";

const schema = z.object({ ok: z.literal(true), n: z.number() });
const good = { ok: true, n: 1 };
const run = (client: ReturnType<typeof createAiClient>, role: "planner" | "writer" | "critic" = "planner") =>
  client.generateJson({ role, system: "You plan a one-page website. SYSTEM", prompt: "PROMPT", schema });

describe("valid output", () => {
  it("returns validated JSON from the primary provider", async () => {
    const { fetchImpl, calls } = fakeProviders(() => ({ json: good }));
    const client = createAiClient(testClientOptions(fetchImpl).options);
    const result = await run(client);
    expect(result).toMatchObject({ data: good, provider: "gemini", fellBack: false, calls: 1 });
    expect(calls).toHaveLength(1);
  });

  it("sends Gemini its key in a header (never the URL) and turns thinking off", async () => {
    const urls: string[] = [];
    const { fetchImpl, calls } = fakeProviders(() => ({ json: good }));
    const spy = ((url: RequestInfo | URL, init?: RequestInit) => (urls.push(String(url)), fetchImpl(url, init))) as typeof fetch;
    await run(createAiClient(testClientOptions(spy).options));
    expect(urls[0]).not.toContain(TEST_KEYS.gemini);
    expect(urls[0]).toContain(`/models/${AI_MODELS.planner.primary.model}:generateContent`);
    const gen = calls[0].body.generationConfig as Record<string, unknown>;
    expect(gen.responseMimeType).toBe("application/json");
    expect(gen.thinkingConfig).toEqual({ thinkingBudget: 0 });
  });

  it("sends Groq JSON mode and low reasoning effort", async () => {
    const { fetchImpl, calls } = fakeProviders(() => ({ json: good }));
    const result = await run(createAiClient(testClientOptions(fetchImpl).options), "writer");
    expect(result.provider).toBe("groq");
    expect(calls[0].body).toMatchObject({
      model: AI_MODELS.writer.primary.model,
      response_format: { type: "json_object" },
      reasoning_effort: "low",
    });
  });

  it("tolerates code fences and chatter around the JSON", async () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Sure! Here you go: {"a":1} Hope that helps.')).toEqual({ a: 1 });
    expect(() => extractJson("no json here")).toThrow();
    const { fetchImpl } = fakeProviders(() => ({ text: "```json\n" + JSON.stringify(good) + "\n```" }));
    expect((await run(createAiClient(testClientOptions(fetchImpl).options))).data).toEqual(good);
  });

  it("ignores Gemini 'thought' parts", async () => {
    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: "I should think", thought: true }, { text: JSON.stringify(good) }] } }] }),
        { status: 200 },
      )) as typeof fetch;
    expect((await run(createAiClient(testClientOptions(fetchImpl).options))).data).toEqual(good);
  });
});

describe("invalid JSON", () => {
  it("asks again with the problem named, then succeeds", async () => {
    let n = 0;
    const { fetchImpl, calls } = fakeProviders(() => (n++ === 0 ? { text: "this is not json" } : { json: good }));
    const result = await run(createAiClient(testClientOptions(fetchImpl).options));
    expect(result.data).toEqual(good);
    expect(result.calls).toBe(2);
    expect(calls[1].prompt).toContain("previous reply was rejected");
    expect(calls[1].provider).toBe("gemini");
  });

  it("treats a schema mismatch like invalid JSON", async () => {
    let n = 0;
    const { fetchImpl, calls } = fakeProviders(() => (n++ === 0 ? { json: { ok: false, n: "x" } } : { json: good }));
    await run(createAiClient(testClientOptions(fetchImpl).options));
    expect(calls[1].prompt).toMatch(/ok|n:/);
  });

  it("falls back to the other provider when the primary keeps failing the schema", async () => {
    const { fetchImpl, calls } = fakeProviders((c) => (c.provider === "gemini" ? { text: "nope" } : { json: good }));
    const result = await run(createAiClient(testClientOptions(fetchImpl).options));
    expect(result).toMatchObject({ provider: "groq", fellBack: true });
    expect(calls.filter((c) => c.provider === "gemini")).toHaveLength(AI_LIMITS.schemaRetries + 1);
  });
});

describe("rate limits and errors", () => {
  it("retries with exponential backoff, then falls back to the other provider", async () => {
    const { fetchImpl, calls } = fakeProviders((c) => (c.provider === "gemini" ? { status: 429 } : { json: good }));
    const { options, sleeps } = testClientOptions(fetchImpl);
    const result = await run(createAiClient(options));
    expect(result).toMatchObject({ provider: "groq", fellBack: true });
    expect(calls.filter((c) => c.provider === "gemini")).toHaveLength(AI_LIMITS.retries + 1);
    expect(sleeps).toEqual([AI_LIMITS.baseDelayMs, AI_LIMITS.baseDelayMs * 2]);
  });

  it("recovers on the same provider when a retry works", async () => {
    let n = 0;
    const { fetchImpl } = fakeProviders(() => (n++ < 2 ? { status: 503 } : { json: good }));
    const result = await run(createAiClient(testClientOptions(fetchImpl).options));
    expect(result).toMatchObject({ provider: "gemini", fellBack: false, calls: 1 });
  });

  it("waits for a short Retry-After", async () => {
    let n = 0;
    const { fetchImpl } = fakeProviders(() => (n++ === 0 ? { status: 429, retryAfter: "3" } : { json: good }));
    const { options, sleeps } = testClientOptions(fetchImpl);
    await run(createAiClient(options));
    expect(sleeps[0]).toBeGreaterThanOrEqual(3000);
  });

  it("does not wait out a long Retry-After: it falls back immediately", async () => {
    const { fetchImpl, calls } = fakeProviders((c) => (c.provider === "gemini" ? { status: 429, retryAfter: "120" } : { json: good }));
    const { options, sleeps } = testClientOptions(fetchImpl);
    const result = await run(createAiClient(options));
    expect(result.fellBack).toBe(true);
    expect(sleeps).toEqual([]);
    expect(calls.filter((c) => c.provider === "gemini")).toHaveLength(1);
  });

  it("does not retry a rejected key, and falls back", async () => {
    const { fetchImpl, calls } = fakeProviders((c) => (c.provider === "gemini" ? { status: 403 } : { json: good }));
    const { options, sleeps } = testClientOptions(fetchImpl);
    const result = await run(createAiClient(options));
    expect(result.fellBack).toBe(true);
    expect(calls.filter((c) => c.provider === "gemini")).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it("retries network failures", async () => {
    const { fetchImpl, calls } = fakeProviders((c) => (c.index < 2 ? { throws: "network" } : { json: good }));
    const result = await run(createAiClient(testClientOptions(fetchImpl).options));
    expect(result).toMatchObject({ provider: "gemini", fellBack: false });
    expect(calls).toHaveLength(3);
  });

  it("hands a hung request straight to another provider", async () => {
    const { fetchImpl, calls } = fakeProviders((c) => (c.provider === "gemini" ? { throws: "timeout" } : { json: good }));
    const result = await run(createAiClient(testClientOptions(fetchImpl).options));
    expect(result).toMatchObject({ provider: "groq", fellBack: true });
    expect(calls).toHaveLength(2);
  });

  it("retries a timeout when nobody else can take the task", async () => {
    const { fetchImpl } = fakeProviders((c) => (c.index === 0 ? { throws: "timeout" } : { json: good }));
    const { options } = testClientOptions(fetchImpl, { keys: { gemini: TEST_KEYS.gemini } });
    expect(await run(createAiClient(options))).toMatchObject({ provider: "gemini" });
  });

  it("skips a provider with no key", async () => {
    const { fetchImpl, calls } = fakeProviders(() => ({ json: good }));
    const { options } = testClientOptions(fetchImpl, { keys: { groq: TEST_KEYS.groq } });
    const result = await run(createAiClient(options));
    expect(result).toMatchObject({ provider: "groq", fellBack: true });
    expect(calls.every((c) => c.provider === "groq")).toBe(true);
  });
});

describe("both providers failing", () => {
  it("throws AiUnavailableError with a safe reason per provider", async () => {
    const { fetchImpl } = fakeProviders(() => ({ status: 500, message: `boom ${TEST_KEYS.gemini}` }));
    const { options } = testClientOptions(fetchImpl);
    const error = await run(createAiClient(options)).catch((e) => e);
    expect(error).toBeInstanceOf(AiUnavailableError);
    expect(error.failures).toEqual(["gemini: SERVER", "groq: SERVER"]);
    expect(error.message).not.toContain(TEST_KEYS.gemini);
    expect(error.message).not.toContain(TEST_KEYS.groq);
  });

  it("reports 'not configured' when there are no keys", async () => {
    const { fetchImpl, calls } = fakeProviders(() => ({ json: good }));
    const { options } = testClientOptions(fetchImpl, { keys: {} });
    const error = await run(createAiClient(options)).catch((e) => e);
    expect(error).toBeInstanceOf(AiUnavailableError);
    expect(error.failures).toEqual(["gemini: not configured", "groq: not configured"]);
    expect(calls).toHaveLength(0);
  });

  it("surfaces a typed error for single calls", async () => {
    const { fetchImpl } = fakeProviders(() => ({ status: 429 }));
    const client = createAiClient(testClientOptions(fetchImpl).options);
    const error = await client.generateText("planner", AI_MODELS.planner.primary, { system: "s", prompt: "p" }).catch((e) => e);
    expect(error).toBeInstanceOf(AiProviderError);
    expect(error.code).toBe("RATE_LIMITED");
  });
});

describe("sharing a silent provider's work", () => {
  const groqDown = () => fakeProviders((c) => (c.provider === "groq" ? { status: 503 } : { json: good }));

  it("spreads its tasks evenly over the others", async () => {
    const { fetchImpl } = groqDown();
    const client = createAiClient(testClientOptions(fetchImpl, { keys: ALL_KEYS }).options);
    const took: string[] = [];
    for (let i = 0; i < 6; i++) took.push((await run(client, "writer")).provider);
    expect(took.sort()).toEqual(["gemini", "gemini", "nvidia", "nvidia", "openrouter", "openrouter"]);
  });

  it("spreads tasks that fail at the same moment", async () => {
    const { fetchImpl } = groqDown();
    const client = createAiClient(testClientOptions(fetchImpl, { keys: ALL_KEYS }).options);
    const took = await Promise.all([0, 1, 2].map(() => run(client, "writer")));
    expect(new Set(took.map((r) => r.provider))).toEqual(new Set(["gemini", "openrouter", "nvidia"]));
  });

  it("passes over a silent provider for a while, then tries it again", async () => {
    let clock = 0;
    let down = true;
    const { fetchImpl, calls } = fakeProviders((c) => (c.provider === "groq" && down ? { status: 503 } : { json: good }));
    const client = createAiClient(testClientOptions(fetchImpl, { keys: ALL_KEYS, now: () => clock }).options);
    await run(client, "writer");
    const before = calls.filter((c) => c.provider === "groq").length;
    await run(client, "writer");
    expect(calls.filter((c) => c.provider === "groq")).toHaveLength(before);
    down = false;
    clock += AI_LIMITS.cooldownMs + 1;
    expect(await run(client, "writer")).toMatchObject({ provider: "groq", fellBack: false });
  });

  it("only ever uses free OpenRouter models", () => {
    const specs = Object.values(AI_MODELS).flatMap((m) => [m.primary, m.fallback, ...(m.others ?? [])]);
    for (const spec of specs.filter((s) => s.provider === "openrouter")) expect(spec.model).toMatch(/:free$/);
  });
});

describe("logging", () => {
  it("records provider, model and outcome only: never keys, prompts or replies", async () => {
    const events: AiLogEvent[] = [];
    const { fetchImpl } = fakeProviders((c) => (c.provider === "gemini" ? { status: 429 } : { json: good }));
    const { options } = testClientOptions(fetchImpl, { log: (e) => events.push(e) });
    await createAiClient(options).generateJson({ role: "planner", system: "You plan a one-page website.", prompt: "SECRET-BUSINESS-DETAILS 973-555-0142", schema });
    const text = JSON.stringify(events);
    expect(events.length).toBeGreaterThan(0);
    expect(text).not.toContain(TEST_KEYS.gemini);
    expect(text).not.toContain(TEST_KEYS.groq);
    expect(text).not.toContain("SECRET-BUSINESS-DETAILS");
    expect(text).not.toContain("555-0142");
    expect(events.some((e) => e.error === "RATE_LIMITED")).toBe(true);
    expect(events.some((e) => e.ok && e.provider === "groq")).toBe(true);
  });
});


describe("several Gemini keys", () => {
  const keys = { ...TEST_KEYS, geminiSpares: ["test-gemini-two-eeeeeeeeeeeeeeee", "test-gemini-three-ffffffffffffff"] };
  /** Which key each Gemini request carried, as 1, 2 or 3. */
  function pool(handler: (key: number) => Parameters<typeof fakeProviders>[0] extends (c: never) => infer R ? R : never, extra: Partial<Parameters<typeof createAiClient>[0]> = {}) {
    const used: number[] = [];
    const events: AiLogEvent[] = [];
    const { fetchImpl } = fakeProviders((c) => (c.provider === "gemini" ? handler(used.at(-1)!) : { json: good }));
    const spy = ((url: RequestInfo | URL, init?: RequestInit) => {
      const sent = new Headers(init?.headers).get("x-goog-api-key");
      if (sent) used.push([keys.gemini, ...keys.geminiSpares].indexOf(sent) + 1);
      return fetchImpl(url, init);
    }) as typeof fetch;
    const client = createAiClient(testClientOptions(spy, { keys, log: (e) => events.push(e), ...extra }).options);
    return { client, used, events };
  }

  it("takes them in turn, so no key does all the work, and never logs a key", async () => {
    const s = pool(() => ({ json: good }));
    for (let i = 0; i < 6; i++) await run(s.client);
    expect(s.used).toEqual([1, 2, 3, 1, 2, 3]);
    expect(s.events.map((e) => e.key)).toEqual([1, 2, 3, 1, 2, 3]);
    expect(JSON.stringify(s.events)).not.toContain("test-gemini");
  });

  it("hands the call straight to the next key when one is limited, and rests the limited one", async () => {
    const s = pool((key) => (key === 1 ? { status: 429 } : { json: good }));
    expect(await run(s.client)).toMatchObject({ provider: "gemini", fellBack: false, calls: 1 });
    expect(s.used).toEqual([1, 2]);
    await run(s.client);
    await run(s.client);
    expect(s.used.slice(2)).not.toContain(1);
  });

  it("drops only the key that was refused", async () => {
    const s = pool((key) => (key === 1 ? { status: 401 } : { json: good }));
    expect((await run(s.client)).provider).toBe("gemini");
    expect(s.client.available(["gemini"])).toEqual(["gemini"]);
  });

  it("moves to another provider only when every key is limited", async () => {
    const s = pool(() => ({ status: 429, message: "Quota exceeded: GenerateRequestsPerDayPerProjectPerModel-FreeTier" }));
    expect(await run(s.client)).toMatchObject({ provider: "groq", fellBack: true });
    expect(s.used).toEqual([1, 2, 3]);
  });

  it("brings a limited key back after its rest", async () => {
    let clock = 1_000_000;
    let limited = true;
    const s = pool((key) => (key === 1 && limited ? { status: 429 } : { json: good }), { now: () => clock });
    await run(s.client);
    limited = false;
    clock += AI_LIMITS.cooldownMs + 1;
    await run(s.client);
    await run(s.client);
    // The unused third key goes first, then the first one is back in the rotation.
    expect(s.used).toEqual([1, 2, 3, 1]);
  });
});

describe("a spent daily allowance", () => {
  it("is not asked again and again: the task goes to someone else at once, and it rests longer", async () => {
    let clock = 1_000_000;
    const { fetchImpl, calls } = fakeProviders((c) => (c.provider === "gemini" ? { status: 429, message: "Rate limit exceeded: free-models-per-day." } : { json: good }));
    const { options, sleeps } = testClientOptions(fetchImpl, { now: () => clock });
    const client = createAiClient(options);
    expect((await run(client)).provider).toBe("groq");
    expect(calls.filter((c) => c.provider === "gemini")).toHaveLength(1);
    expect(sleeps).toEqual([]);
    clock += AI_LIMITS.cooldownMs + 1;
    expect(client.available(["gemini"])).toEqual([]);
    clock += AI_LIMITS.longCooldownMs;
    expect(client.available(["gemini"])).toEqual(["gemini"]);
  });
});
