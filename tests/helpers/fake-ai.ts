import type { AiClientOptions } from "@/lib/server/ai/providers";

export type Role = "planner" | "writer" | "critic" | "analytics-planner" | "analytics-writer" | "analytics-reviewer" | "assist-planner" | "assist-worker" | "assist-reviewer" | "assist-split" | "draft" | "themes-planner" | "themes-worker" | "themes-reviewer" | "voice-planner" | "voice-worker" | "voice-reviewer" | "radar-planner" | "radar-split" | "radar-worker" | "radar-reviewer" | "other";

export interface FakeCall {
  provider: "gemini" | "groq" | "openrouter" | "nvidia";
  model: string;
  role: Role;
  system: string;
  prompt: string;
  /** The raw request body, for checking provider-specific options. */
  body: Record<string, unknown>;
  index: number;
}

export type FakeReply =
  | { json: unknown }
  | { text: string }
  | { status: number; retryAfter?: string; message?: string }
  | { throws: "timeout" | "network" };

function roleOf(system: string): Role {
  if (system.includes("You plan a one-page website")) return "planner";
  if (system.includes("You write website copy")) return "writer";
  if (system.includes("review website copy drafts")) return "critic";
  if (system.includes("You plan a weekly business check-up")) return "analytics-planner";
  if (system.includes("You write a weekly business check-up")) return "analytics-writer";
  if (system.includes("You review a weekly business check-up")) return "analytics-reviewer";
  if (system.includes("A writer has stopped responding. Share its unfinished steps")) return "assist-split";
  if (/^You (plan a Monday Brief|plan how to fill|plan a neighbor swap|plan a short "did it work)/.test(system)) return "assist-planner";
  if (/^You (write one part of a Monday Brief|draft for the owner of a small local business\. They approve|help the owner of a small local business team up|write one part of a short report)/.test(system)) return "assist-worker";
  if (/^You review (a Monday Brief|an offer and a post|neighbor-swap suggestions|a short report on whether)/.test(system)) return "assist-reviewer";
  if (/^You plan (how to read a small local business's customer reviews|one practical fix)/.test(system)) return "themes-planner";
  if (/^You (tag customer reviews|give a second, independent reading|suggest ONE thing)/.test(system)) return "themes-worker";
  if (/^You review (tags that readers put|one suggested fix)/.test(system)) return "themes-reviewer";
  if (system.includes("You draft a short")) return "draft";
  if (system.includes("You plan how to turn a shop owner's spoken note")) return "voice-planner";
  if (system.includes("You draft for the owner of a small local shop from a note they spoke")) return "voice-worker";
  if (system.includes("You review drafts made from a shop owner's spoken note")) return "voice-reviewer";
  if (system.includes("You sort the messages a small local shop received")) return "radar-planner";
  if (system.includes("A writer has stopped responding")) return "radar-split";
  if (system.includes("to ONE message they received")) return "radar-worker";
  if (system.includes("You review replies drafted to messages")) return "radar-reviewer";
  return "other";
}

/**
 * A fake of the providers' HTTP APIs, in their real response shapes.
 * `handler` decides each reply; `calls` records every request.
 */
export function fakeProviders(handler: (call: FakeCall) => FakeReply | Promise<FakeReply>) {
  const calls: FakeCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    const provider = url.includes("generativelanguage") || url.includes("gemini") ? "gemini" : url.includes("openrouter") ? "openrouter" : url.includes("nvidia") ? "nvidia" : "groq";
    let system = "";
    let prompt = "";
    let model = "";
    if (provider === "gemini") {
      const b = body as { systemInstruction?: { parts: { text: string }[] }; contents?: { parts: { text: string }[] }[] };
      system = b.systemInstruction?.parts[0]?.text ?? "";
      prompt = b.contents?.[0]?.parts[0]?.text ?? "";
      model = /models\/([^:]+):/.exec(url)?.[1] ?? "";
    } else {
      const b = body as { model?: string; messages?: { role: string; content: string }[] };
      system = b.messages?.find((m) => m.role === "system")?.content ?? "";
      prompt = b.messages?.find((m) => m.role === "user")?.content ?? "";
      model = b.model ?? "";
    }
    const call: FakeCall = { provider, model, role: roleOf(system), system, prompt, body, index: calls.length };
    calls.push(call);
    const reply = await handler(call);

    if ("throws" in reply) {
      const err = new Error(reply.throws);
      err.name = reply.throws === "timeout" ? "TimeoutError" : "TypeError";
      throw err;
    }
    if ("status" in reply) {
      return new Response(JSON.stringify({ error: { message: reply.message ?? "error", status: "ERR" } }), {
        status: reply.status,
        headers: { "content-type": "application/json", ...(reply.retryAfter ? { "retry-after": reply.retryAfter } : {}) },
      });
    }
    const text = "json" in reply ? JSON.stringify(reply.json) : reply.text;
    const payload =
      provider === "gemini"
        ? { candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: Math.ceil((system.length + prompt.length) / 4), candidatesTokenCount: Math.ceil(text.length / 4) } }
        : { choices: [{ message: { content: text }, finish_reason: "stop" }], usage: { prompt_tokens: Math.ceil((system.length + prompt.length) / 4), completion_tokens: Math.ceil(text.length / 4) } };
    return new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

export const TEST_KEYS = { gemini: "test-gemini-key-aaaaaaaaaaaaaaaa", groq: "test-groq-key-bbbbbbbbbbbbbbbbbb" };

export const ALL_KEYS = { ...TEST_KEYS, openrouter: "test-openrouter-key-cccccccccccc", nvidia: "test-nvidia-key-dddddddddddddddd" };

/** Client options with instant sleeps and no jitter. `sleeps` collects every backoff delay. */
export function testClientOptions(fetchImpl: typeof fetch, extra: Partial<AiClientOptions> = {}) {
  const sleeps: number[] = [];
  const options: AiClientOptions = {
    keys: TEST_KEYS,
    fetchImpl,
    sleep: async (ms) => void sleeps.push(ms),
    random: () => 1,
    ...extra,
  };
  return { options, sleeps };
}
