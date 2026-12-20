/**
 * Clients for Gemini, Groq, OpenRouter and NVIDIA, with timeouts, retry with
 * exponential backoff, JSON repair, and handover: when a provider stops
 * answering, its work is shared evenly among the others.
 *
 * - Several Gemini keys are used in turn. One that hits a limit, or is refused,
 *   rests while the others carry on.
 * - Nothing here logs prompts, replies, keys or personal data. The optional
 *   `log` hook receives only: role, provider, model, duration, outcome.
 * - Everything the network touches (fetch, sleep, random) can be injected, so
 *   tests run with mocked providers and no real calls.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { z } from "zod";

import {
  AI_LIMITS,
  AI_MODELS,
  AI_PROVIDERS,
  DEFAULT_API_BASE,
  GEMINI_LITE,
  type AiProvider,
  type AiRole,
  type ModelSpec,
  type RoleModels,
} from "../../../config/ai-models.ts";

export type AiErrorCode =
  | "NOT_CONFIGURED"
  | "AUTH"
  | "RATE_LIMITED"
  | "TIMEOUT"
  | "NETWORK"
  | "SERVER"
  | "BAD_REQUEST"
  | "EMPTY"
  | "TRUNCATED";

export class AiProviderError extends Error {
  code: AiErrorCode;
  provider: AiProvider;
  status: number | undefined;
  /** Worth trying the same provider again. */
  retryable: boolean;
  retryAfterMs: number | undefined;
  /** A daily allowance is spent, so asking again soon is pointless. */
  daily: boolean;
  constructor(
    code: AiErrorCode,
    provider: AiProvider,
    message: string,
    opts: { status?: number; retryable?: boolean; retryAfterMs?: number; daily?: boolean } = {},
  ) {
    super(message);
    this.name = "AiProviderError";
    this.code = code;
    this.provider = provider;
    this.status = opts.status;
    this.retryable = opts.retryable ?? false;
    this.retryAfterMs = opts.retryAfterMs;
    this.daily = opts.daily ?? false;
  }
}

/** Every provider failed. `failures` has a short, safe reason per provider. */
export class AiUnavailableError extends Error {
  failures: string[];
  constructor(failures: string[]) {
    const each = [...new Set(failures)];
    super(`AI providers unavailable: ${each.join(" | ")}`);
    this.name = "AiUnavailableError";
    this.failures = each;
  }
}

export interface AiKeys {
  gemini?: string | undefined;
  /** More Gemini keys, used in turn with the first. */
  geminiSpares?: readonly string[] | undefined;
  groq?: string | undefined;
  openrouter?: string | undefined;
  nvidia?: string | undefined;
  geminiBaseUrl?: string | undefined;
  groqBaseUrl?: string | undefined;
  openrouterBaseUrl?: string | undefined;
  nvidiaBaseUrl?: string | undefined;
}

export interface AiLogEvent {
  role: string;
  provider: AiProvider;
  model: string;
  ms: number;
  ok: boolean;
  /** 1-based try number for this provider. */
  attempt: number;
  error?: AiErrorCode | "BAD_JSON";
  /** The host the request went to, e.g. generativelanguage.googleapis.com. Never a key or a path with one. */
  host: string;
  /** With several keys for a provider: which one took the call, counting from 1. Never the key. */
  key?: number;
  /** For BAD_JSON: which of our checks refused the reply, in our own words. Never the reply itself. */
  why?: string;
  /** Token counts as the provider reported them, when it did. */
  tokensIn?: number;
  tokensOut?: number;
}

export interface AiClientOptions {
  keys: AiKeys;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => number;
  log?: (event: AiLogEvent) => void;
}

export interface TextRequest {
  system: string;
  prompt: string;
  /** Ask the provider for a JSON object. */
  json?: boolean;
  /** How long to wait for one HTTP call, if less than the usual. */
  timeoutMs?: number | undefined;
}

export interface TextResult {
  text: string;
  provider: AiProvider;
  model: string;
  ms: number;
  /** As the provider reported them, when it did. */
  tokensIn?: number;
  tokensOut?: number;
}

export interface JsonRequest<T> {
  role: AiRole;
  system: string;
  prompt: string;
  schema: z.ZodType<T>;
  /** Overrides AI_MODELS[role]. */
  models?: RoleModels;
  /** Which provider this task was handed to. Defaults to the role's primary. */
  prefer?: AiProvider;
  /** How long to wait for one HTTP call, when someone is waiting on the answer. */
  timeoutMs?: number;
  /** Only `prefer` may do this task: no handover here, because the caller decides who takes over. */
  pinned?: boolean;
}

export interface JsonResult<T> {
  data: T;
  provider: AiProvider;
  model: string;
  /** True when the provider the task was meant for didn't produce this. */
  fellBack: boolean;
  /** Provider calls made in total, across all providers. */
  calls: number;
}

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** "12s" / "1.5s" (Gemini RetryInfo) → ms. */
function parseDuration(text: unknown): number | undefined {
  if (typeof text !== "string") return undefined;
  const m = /^(\d+(?:\.\d+)?)s$/.exec(text);
  return m ? Math.round(Number(m[1]) * 1000) : undefined;
}

function retryAfterFrom(res: Response, body: unknown): number | undefined {
  const header = res.headers.get("retry-after");
  if (header && /^\d+(\.\d+)?$/.test(header)) return Math.round(Number(header) * 1000);
  const details = (body as { error?: { details?: { retryDelay?: unknown }[] } })?.error?.details;
  for (const d of details ?? []) {
    const ms = parseDuration(d?.retryDelay);
    if (ms !== undefined) return ms;
  }
  return undefined;
}

/** True when a 429 says a per-day allowance is spent: Gemini's quota ids, or OpenRouter's and Groq's messages. */
function dailyQuota(body: unknown): boolean {
  const error = (body as { error?: { message?: unknown; details?: { violations?: { quotaId?: unknown }[] }[] } } | null)?.error;
  const words = [error?.message, ...(error?.details ?? []).flatMap((d) => (d?.violations ?? []).map((v) => v?.quotaId))];
  return words.some((w) => typeof w === "string" && /per[-_ ]?day|\((?:RPD|TPD)\)/i.test(w));
}

/** Pulls a JSON value out of a reply, tolerating thinking blocks, ``` fences and chatter around it. */
export function extractJson(text: string): unknown {
  const trimmed = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(trimmed.slice(start, end + 1));
    throw new Error("no JSON object in reply");
  }
}

/** Short, content-free description of why a reply was rejected. */
function describeIssues(error: unknown): string {
  if (error instanceof z.ZodError) {
    return error.issues
      .slice(0, 6)
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ");
  }
  return error instanceof Error ? error.message : "invalid JSON";
}

/**
 * Why a reply was refused, for logs: our own check messages and the paths they
 * apply to, never the model's words (a JSON parse error would quote them).
 */
function whyRefused(error: unknown): string {
  if (!(error instanceof z.ZodError)) return "not JSON";
  return error.issues
    .slice(0, 3)
    .map((i) => `${i.path.join(".") || "(root)"}: ${i.code === "custom" ? i.message : i.code}`)
    .join("; ")
    .slice(0, 200);
}

/** Token counts from a provider's reply: Gemini's usageMetadata, or the OpenAI-style usage block. */
function tokensOf(provider: AiProvider, payload: Record<string, unknown> | null): { tokensIn?: number; tokensOut?: number } {
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  if (provider === "gemini") {
    const u = payload?.usageMetadata as { promptTokenCount?: unknown; candidatesTokenCount?: unknown; thoughtsTokenCount?: unknown } | undefined;
    const out = num(u?.candidatesTokenCount);
    const thoughts = num(u?.thoughtsTokenCount);
    const tokensIn = num(u?.promptTokenCount);
    const tokensOut = out === undefined && thoughts === undefined ? undefined : (out ?? 0) + (thoughts ?? 0);
    return { ...(tokensIn !== undefined ? { tokensIn } : {}), ...(tokensOut !== undefined ? { tokensOut } : {}) };
  }
  const u = payload?.usage as { prompt_tokens?: unknown; completion_tokens?: unknown } | undefined;
  const tokensIn = num(u?.prompt_tokens);
  const tokensOut = num(u?.completion_tokens);
  return { ...(tokensIn !== undefined ? { tokensIn } : {}), ...(tokensOut !== undefined ? { tokensOut } : {}) };
}

export function createAiClient(options: AiClientOptions) {
  const doFetch = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? realSleep;
  const random = options.random ?? Math.random;
  const { keys } = options;

  const now = options.now ?? Date.now;
  const geminiKeys = [...new Set([keys.gemini, ...(keys.geminiSpares ?? [])].filter((k): k is string => Boolean(k)))];
  const keysOf = (provider: AiProvider): string[] => (provider === "gemini" ? geminiKeys : keys[provider] ? [keys[provider]!] : []);
  const hasKey = (provider: AiProvider) => keysOf(provider).length > 0;
  const baseUrl = (provider: AiProvider) => keys[`${provider}BaseUrl`] ?? DEFAULT_API_BASE[provider];
  const hostOf = (provider: AiProvider) => new URL(baseUrl(provider)).host;

  /** How many tasks each provider has taken over from another, so the next goes to whoever has fewest. */
  const takeovers = new Map<AiProvider, number>();
  /** Providers that recently stopped answering, and until when to pass them over. */
  const downUntil = new Map<string, number>();
  const idOf = (spec: ModelSpec) => `${spec.provider}:${spec.model}`;
  const isDown = (spec: ModelSpec) => (downUntil.get(idOf(spec)) ?? 0) > now();

  /** Calls each key has taken, so the next goes to whichever has done least. */
  const keyUse = new Map<string, number>();
  /** Keys resting after a limit or a refusal: "provider:key:model", or "provider:key:*" for a refused key. */
  const keyDown = new Map<string, number>();
  const keyResting = (spec: ModelSpec, slot: number) =>
    [`${spec.provider}:${slot}:*`, `${spec.provider}:${slot}:${spec.model}`].some((id) => (keyDown.get(id) ?? 0) > now());
  /** A limit or a refusal belongs to one key, so another key may still do the job. */
  const keysFault = (e: AiProviderError) => e.code === "RATE_LIMITED" || e.code === "AUTH" || e.status === 402;
  const cooldownFor = (e: AiProviderError) =>
    e.code === "AUTH" || e.status === 402 || e.daily ? AI_LIMITS.longCooldownMs : Math.max(AI_LIMITS.cooldownMs, e.retryAfterMs ?? 0);

  /** The rested key that has done least, skipping `tried`. Undefined when none is rested. */
  function freshKey(spec: ModelSpec, tried: Set<number>): number | undefined {
    const used = (slot: number) => keyUse.get(`${spec.provider}:${slot}`) ?? 0;
    const free = keysOf(spec.provider)
      .map((_, slot) => slot)
      .filter((slot) => !tried.has(slot) && !keyResting(spec, slot));
    return free.length ? free.reduce((best, slot) => (used(slot) < used(best) ? slot : best)) : undefined;
  }

  function noteFailure(spec: ModelSpec, e: AiProviderError) {
    // A request the provider answered but refused says nothing about its health.
    if (e.code === "BAD_REQUEST" && e.status !== 402) return;
    if (e.code === "TRUNCATED" || e.code === "NOT_CONFIGURED") return;
    downUntil.set(idOf(spec), now() + cooldownFor(e));
  }

  /**
   * Which provider tries a task next. The one it was meant for goes first. After
   * that, healthy backups, whoever has taken over the fewest tasks first. Ones
   * that recently stopped answering are a last resort.
   */
  function nextSpec(preferred: ModelSpec, left: ModelSpec[]): ModelSpec {
    if (left.includes(preferred) && !isDown(preferred)) return preferred;
    const healthy = left.filter((s) => !isDown(s));
    const pool = healthy.length ? healthy : left;
    const load = (s: ModelSpec) => takeovers.get(s.provider) ?? 0;
    const pick = pool.reduce((best, s) => (load(s) < load(best) ? s : best));
    if (pick !== preferred) takeovers.set(pick.provider, load(pick) + 1);
    return pick;
  }

  /** One HTTP call with one key. No retries. */
  async function callOnce(spec: ModelSpec, req: TextRequest, slot: number): Promise<TextResult> {
    const { provider, model } = spec;
    const key = keysOf(provider)[slot];
    if (!key) throw new AiProviderError("NOT_CONFIGURED", provider, `${provider} API key is not set`);

    const started = Date.now();
    let url: string;
    let headers: Record<string, string>;
    let body: unknown;

    if (provider === "gemini") {
      url = `${baseUrl(provider)}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      headers = { "content-type": "application/json", "x-goog-api-key": key };
      const generationConfig: Record<string, unknown> = {
        temperature: spec.temperature,
        maxOutputTokens: spec.maxOutputTokens,
      };
      if (req.json) generationConfig.responseMimeType = "application/json";
      // The lite model takes a level, not a budget.
      if (spec.thinking === "off") generationConfig.thinkingConfig = model === GEMINI_LITE ? { thinkingLevel: "MINIMAL" } : { thinkingBudget: 0 };
      if (spec.thinking === "low") generationConfig.thinkingConfig = { thinkingLevel: "low" };
      body = {
        systemInstruction: { parts: [{ text: req.system }] },
        contents: [{ role: "user", parts: [{ text: req.prompt }] }],
        generationConfig,
      };
    } else {
      url = `${baseUrl(provider)}/v1/chat/completions`;
      headers = { "content-type": "application/json", authorization: `Bearer ${key}` };
      const payload: Record<string, unknown> = {
        model,
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: req.prompt },
        ],
        temperature: spec.temperature,
        [provider === "groq" ? "max_completion_tokens" : "max_tokens"]: spec.maxOutputTokens,
      };
      // Only Groq's JSON mode is relied on; the others are asked in the prompt and their replies parsed.
      if (req.json && provider === "groq") payload.response_format = { type: "json_object" };
      if (spec.reasoningEffort && provider === "groq") payload.reasoning_effort = spec.reasoningEffort;
      if (spec.reasoningEffort && provider === "openrouter") payload.reasoning = { effort: spec.reasoningEffort };
      if (spec.thinking === "off" && provider === "nvidia") payload.chat_template_kwargs = { enable_thinking: false };
      body = payload;
    }

    let res: Response;
    try {
      res = await doFetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(req.timeoutMs ?? AI_LIMITS.timeoutMs),
        cache: "no-store",
      });
    } catch (err) {
      const name = (err as Error)?.name;
      if (name === "TimeoutError" || name === "AbortError") {
        throw new AiProviderError("TIMEOUT", provider, `${provider} timed out`, { retryable: true });
      }
      throw new AiProviderError("NETWORK", provider, `${provider} unreachable`, { retryable: true });
    }

    let payload: Record<string, unknown> | null;
    try {
      payload = (await res.json()) as Record<string, unknown> | null;
    } catch (err) {
      const name = (err as Error)?.name;
      // The wait ran out while the answer was still arriving. That is a timeout, not an empty reply.
      if (name === "TimeoutError" || name === "AbortError") throw new AiProviderError("TIMEOUT", provider, `${provider} timed out`, { retryable: true });
      payload = null;
    }

    if (!res.ok) {
      const status = res.status;
      const retryAfterMs = retryAfterFrom(res, payload);
      if (status === 401 || status === 403) {
        throw new AiProviderError("AUTH", provider, `${provider} rejected the API key`, { status });
      }
      if (status === 429) {
        const daily = dailyQuota(payload);
        throw new AiProviderError("RATE_LIMITED", provider, `${provider} ${daily ? "daily free allowance is used up" : "rate limit reached"}`, {
          status,
          retryable: !daily,
          retryAfterMs,
          daily,
        });
      }
      if (status >= 500) {
        throw new AiProviderError("SERVER", provider, `${provider} server error (${status})`, {
          status,
          retryable: true,
          retryAfterMs,
        });
      }
      if (status === 402) {
        throw new AiProviderError("BAD_REQUEST", provider, `${provider} free quota is used up`, { status });
      }
      throw new AiProviderError("BAD_REQUEST", provider, `${provider} rejected the request (${status})`, { status });
    }

    let text = "";
    let truncated = false;
    if (provider === "gemini") {
      const candidate = (payload as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[] })
        ?.candidates?.[0];
      text = (candidate?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("");
      truncated = candidate?.finishReason === "MAX_TOKENS";
    } else {
      const choice = (payload as { choices?: { message?: { content?: string | null }; finish_reason?: string }[] })?.choices?.[0];
      text = choice?.message?.content ?? "";
      truncated = choice?.finish_reason === "length";
    }
    const usage = tokensOf(provider, payload);
    if (!text.trim()) {
      throw new AiProviderError(truncated ? "TRUNCATED" : "EMPTY", provider, `${provider} returned no text`, {
        retryable: !truncated,
      });
    }
    // A cut-off reply is returned as is: it is almost never valid JSON, and the
    // caller's JSON repair loop then asks again.
    return { text, provider, model, ms: Date.now() - started, ...usage };
  }

  /**
   * callOnce plus retry with exponential backoff for transient failures. A key
   * that is limited or refused hands the call straight to the next one.
   */
  async function generateText(
    role: string,
    spec: ModelSpec,
    req: TextRequest,
    opts: { retryTimeouts?: boolean } = {},
  ): Promise<TextResult> {
    let attempt = 0;
    let retries = 0;
    const tried = new Set<number>();
    const pool = keysOf(spec.provider).length;
    // With every key resting, the first is tried as a last resort.
    let slot = freshKey(spec, tried) ?? 0;
    for (;;) {
      attempt++;
      keyUse.set(`${spec.provider}:${slot}`, (keyUse.get(`${spec.provider}:${slot}`) ?? 0) + 1);
      const started = Date.now();
      const which = pool > 1 ? { key: slot + 1 } : {};
      try {
        const result = await callOnce(spec, req, slot);
        options.log?.({
          role,
          provider: spec.provider,
          model: spec.model,
          ms: Date.now() - started,
          ok: true,
          attempt,
          host: hostOf(spec.provider),
          ...which,
          ...(result.tokensIn !== undefined ? { tokensIn: result.tokensIn } : {}),
          ...(result.tokensOut !== undefined ? { tokensOut: result.tokensOut } : {}),
        });
        return result;
      } catch (err) {
        const e =
          err instanceof AiProviderError
            ? err
            : new AiProviderError("NETWORK", spec.provider, `${spec.provider} failed`, { retryable: true });
        options.log?.({ role, provider: spec.provider, model: spec.model, ms: Date.now() - started, ok: false, attempt, error: e.code, host: hostOf(spec.provider), ...which });
        if (pool > 1 && keysFault(e)) {
          keyDown.set(`${spec.provider}:${slot}:${e.code === "AUTH" ? "*" : spec.model}`, now() + cooldownFor(e));
          tried.add(slot);
          const next = freshKey(spec, tried);
          if (next !== undefined) {
            slot = next;
            continue;
          }
        }
        retries++;
        const backoff = Math.min(AI_LIMITS.maxDelayMs, AI_LIMITS.baseDelayMs * 2 ** (retries - 1)) * (0.5 + random() / 2);
        const wait = Math.max(backoff, e.retryAfterMs ?? 0);
        // Out of tries, not worth retrying, or the provider asked for a longer wait than we allow:
        // stop and let the caller fall back to the other provider.
        const hung = e.code === "TIMEOUT" && opts.retryTimeouts === false;
        if (hung || !e.retryable || retries > AI_LIMITS.retries || wait > AI_LIMITS.maxDelayMs) throw e;
        await sleep(wait);
        tried.clear();
        slot = freshKey(spec, tried) ?? slot;
      }
    }
  }

  /** Asks for JSON, validates it against `schema`, repairs it, then hands the task to another provider. */
  async function generateJson<T>(req: JsonRequest<T>): Promise<JsonResult<T>> {
    const models = req.models ?? AI_MODELS[req.role];
    const all = [models.primary, models.fallback, ...(models.others ?? [])];
    const preferred = all.find((s) => s.provider === req.prefer) ?? models.primary;
    const wanted = req.pinned ? [preferred] : [models.primary, models.fallback];
    const failures = wanted.filter((s) => !hasKey(s.provider)).map((s) => `${s.provider}: not configured`);
    const left = (req.pinned ? [preferred] : all).filter((s) => hasKey(s.provider));
    let calls = 0;

    while (left.length) {
      const spec = nextSpec(preferred, left);
      left.splice(left.indexOf(spec), 1);
      let prompt = req.prompt;
      for (let tryNo = 0; tryNo <= AI_LIMITS.schemaRetries; tryNo++) {
        let reply: TextResult;
        try {
          calls++;
          // A provider that hangs isn't waited on twice while someone else can take the task.
          reply = await generateText(req.role, spec, { system: req.system, prompt, json: true, timeoutMs: req.timeoutMs }, { retryTimeouts: !req.pinned && left.length === 0 });
        } catch (err) {
          if (err instanceof AiProviderError) noteFailure(spec, err);
          failures.push(`${spec.provider}: ${err instanceof AiProviderError ? err.code : "FAILED"}`);
          break; // hand the task over
        }
        downUntil.delete(idOf(spec));
        try {
          const data = req.schema.parse(extractJson(reply.text));
          return { data, provider: spec.provider, model: spec.model, fellBack: spec !== preferred, calls };
        } catch (parseError) {
          options.log?.({ role: req.role, provider: spec.provider, model: spec.model, ms: reply.ms, ok: false, attempt: tryNo + 1, error: "BAD_JSON", host: hostOf(spec.provider), why: whyRefused(parseError) });
          if (tryNo === AI_LIMITS.schemaRetries) {
            failures.push(`${spec.provider}: BAD_JSON`);
            break;
          }
          prompt =
            `${req.prompt}\n\n---\nYour previous reply was rejected: ${describeIssues(parseError)}.\n` +
            `Reply again with ONLY one JSON object that fits the schema. No prose, no code fences.`;
        }
      }
    }
    throw new AiUnavailableError(failures);
  }

  /**
   * Providers with a key that aren't in a cooldown after failing, in the order
   * given. Once the cooldown ends they are offered again: that is the recovery.
   * With `role`, only the model that role would use has to be rested.
   */
  const resting = (provider: AiProvider, role?: AiRole) => {
    const models = role ? AI_MODELS[role] : undefined;
    const spec = models && [models.primary, models.fallback, ...(models.others ?? [])].find((s) => s.provider === provider);
    return spec ? isDown(spec) : [...downUntil].some(([id, until]) => id.startsWith(`${provider}:`) && until > now());
  };
  const available = (wanted: readonly AiProvider[] = AI_PROVIDERS, role?: AiRole) => wanted.filter((p) => hasKey(p) && !resting(p, role));

  return { generateText, generateJson, hasKey, available };
}

export type AiClient = ReturnType<typeof createAiClient>;
