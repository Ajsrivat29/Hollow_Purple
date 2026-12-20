/**
 * Which AI model does which job. This is the ONE place model names live.
 *
 * Names were checked on 2026-12-01 against each provider's own model list
 * (GET /v1beta/models for Gemini, GET /openai/v1/models for Groq) with the
 * project's keys, and each was called once with a tiny JSON request:
 *   - gemini-2.5-flash: rejected ("no longer available to new users").
 *   - gemini-3.5-flash: works; 17s with default thinking, 0.7s with
 *     thinkingBudget 0, so planning jobs turn thinking off.
 *   - gemini-3.5-flash-lite, openai/gpt-oss-120b, qwen/qwen3.8-27b: work.
 *
 * OpenRouter and NVIDIA were added on 2026-12-04, each model timed with one tiny
 * request. Fast enough: nvidia/nemotron-3.5-lightning-30b-a3b (NVIDIA, under 1s
 * with thinking off) and nemotron-3-ultra on both (about 5s). Left out: the free
 * Gemma models on OpenRouter (rate limited upstream) and mistral-large-4, glm-5.3
 * and kimi-k3.1 on NVIDIA (no answer within 60s).
 * OpenRouter models MUST end in ":free": this project must never cost money.
 *
 * To change a model, edit it here and run `npm run ai:check`.
 *
 * Plain TypeScript with no path aliases so Node scripts can import it.
 */
export const AI_PROVIDERS = ["gemini", "groq", "openrouter", "nvidia"] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

/**
 * Who writes. Work is dealt out to these in turn, so no one provider does all of
 * it and runs into its free limit. Gemini writes as well as planning and
 * judging, and its calls are spread over every Gemini key that is set.
 * OpenRouter comes last because its free daily allowance is the smallest.
 */
export const WRITER_AGENTS: readonly AiProvider[] = ["groq", "gemini", "nvidia", "openrouter"];

const PROVIDER_NAMES: Record<string, string> = { gemini: "Gemini", groq: "Groq", openrouter: "OpenRouter", nvidia: "NVIDIA", rules: "fixed rules" };

/** "Groq, OpenRouter and NVIDIA", for saying on screen who did what. */
export function providerList(providers: readonly string[]): string {
  const all = providers.map((p) => PROVIDER_NAMES[p] ?? p);
  return all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : (all[0] ?? "");
}

export interface ModelSpec {
  provider: AiProvider;
  model: string;
  temperature: number;
  maxOutputTokens: number;
  /** Gemini: "off" sends thinkingBudget 0, "low" thinkingLevel low. NVIDIA: "off" disables thinking. */
  thinking?: "off" | "low";
  /** Groq gpt-oss models and OpenRouter reasoning models. */
  reasoningEffort?: "low" | "medium" | "high";
}

export type AiRole = "planner" | "writer" | "critic" | "analytics-planner" | "analytics-writer" | "analytics-reviewer" | "voice-planner" | "voice-worker" | "voice-reviewer" | "radar-planner" | "radar-worker" | "radar-reviewer" | "tool-writer" | "tool-reviewer" | "assist-planner" | "assist-worker" | "assist-reviewer" | "themes-planner" | "themes-worker" | "themes-reviewer" | "healthcheck-gemini" | "healthcheck-groq" | "healthcheck-openrouter" | "healthcheck-nvidia";

export interface RoleModels {
  primary: ModelSpec;
  /**
   * `fallback` and `others` are the backups, used when the primary is down, rate
   * limited, or keeps returning bad JSON. Its work is shared evenly among them.
   */
  fallback: ModelSpec;
  others?: ModelSpec[];
}

export const GEMINI_FLASH = "gemini-3.5-flash";
export const GEMINI_LITE = "gemini-3.5-flash-lite";
export const OPENROUTER_FREE_MODEL = "openrouter/free";
const GROQ_MAIN = "openai/gpt-oss-120b";
const GROQ_BACKUP = "qwen/qwen3.8-27b";
const OPENROUTER_MAIN = "nvidia/nemotron-3-ultra-550b-a55b:free";
const OPENROUTER_BACKUP = "nvidia/nemotron-3.5-lightning:free";
const NVIDIA_FAST = "nvidia/nemotron-3.5-lightning-30b-a3b";
const NVIDIA_STRONG = "nvidia/nemotron-3-ultra-550b-a55b";

/**
 * Gemini's small writing jobs go to the lite model: it has a free allowance of
 * its own, so writing doesn't use up what planning and reviewing need.
 */
const geminiLite = (temperature: number, maxOutputTokens: number): ModelSpec => ({ provider: "gemini", model: GEMINI_LITE, temperature, maxOutputTokens, thinking: "off" });
const openrouter = (temperature: number, maxOutputTokens: number): ModelSpec => ({ provider: "openrouter", model: OPENROUTER_MAIN, temperature, maxOutputTokens, reasoningEffort: "low" });
const nvidia = (model: string, temperature: number, maxOutputTokens: number): ModelSpec => ({ provider: "nvidia", model, temperature, maxOutputTokens, thinking: "off" });

export const AI_MODELS: Record<AiRole, RoleModels> = {
  /** Plans the page from the owner's facts. Gemini first. */
  planner: {
    primary: { provider: "gemini", model: GEMINI_FLASH, temperature: 0.3, maxOutputTokens: 3000, thinking: "off" },
    fallback: { provider: "groq", model: GROQ_MAIN, temperature: 0.3, maxOutputTokens: 4000, reasoningEffort: "low" },
    others: [openrouter(0.3, 4000), nvidia(NVIDIA_STRONG, 0.3, 4000), geminiLite(0.3, 4000)],
  },
  /** Writes the copy. Groq first, because it is fast enough to run three variants at once. */
  writer: {
    primary: { provider: "groq", model: GROQ_MAIN, temperature: 0.8, maxOutputTokens: 6000, reasoningEffort: "low" },
    fallback: { provider: "gemini", model: GEMINI_FLASH, temperature: 0.8, maxOutputTokens: 6000, thinking: "off" },
    others: [openrouter(0.8, 6000), nvidia(NVIDIA_FAST, 0.8, 6000)],
  },
  /** Judges the drafts. Always a separate call from any writer. Gemini first. */
  critic: {
    primary: { provider: "gemini", model: GEMINI_FLASH, temperature: 0.1, maxOutputTokens: 4000, thinking: "low" },
    fallback: { provider: "groq", model: GROQ_BACKUP, temperature: 0.1, maxOutputTokens: 4000 },
    others: [openrouter(0.1, 4000), nvidia(NVIDIA_STRONG, 0.1, 4000), geminiLite(0.1, 4000)],
  },
  /** Decides what matters in an owner's numbers this week. Gemini first. */
  "analytics-planner": {
    primary: { provider: "gemini", model: GEMINI_FLASH, temperature: 0.2, maxOutputTokens: 2500, thinking: "off" },
    fallback: { provider: "groq", model: GROQ_MAIN, temperature: 0.2, maxOutputTokens: 4000, reasoningEffort: "low" },
    others: [openrouter(0.2, 4000), nvidia(NVIDIA_STRONG, 0.2, 4000), geminiLite(0.2, 4000)],
  },
  /** Writes recommendations and drafts from the plan. Groq first. Code fills in every number. */
  "analytics-writer": {
    primary: { provider: "groq", model: GROQ_MAIN, temperature: 0.4, maxOutputTokens: 5000, reasoningEffort: "low" },
    fallback: geminiLite(0.4, 4000),
    others: [openrouter(0.4, 5000), nvidia(NVIDIA_FAST, 0.4, 5000)],
  },
  /** Scores the written check-up against its facts. A separate call from any writer. Gemini first. */
  "analytics-reviewer": {
    primary: { provider: "gemini", model: GEMINI_FLASH, temperature: 0, maxOutputTokens: 800, thinking: "off" },
    fallback: { provider: "groq", model: GROQ_MAIN, temperature: 0, maxOutputTokens: 2000, reasoningEffort: "low" },
    others: [openrouter(0, 2000), nvidia(NVIDIA_FAST, 0, 1500), geminiLite(0, 2000)],
  },
  /** Voice Inbox: turns a spoken note into steps. Gemini first. The owner is waiting, so only quick models. */
  "voice-planner": {
    primary: { provider: "gemini", model: GEMINI_FLASH, temperature: 0.1, maxOutputTokens: 1500, thinking: "off" },
    fallback: { provider: "groq", model: GROQ_MAIN, temperature: 0.1, maxOutputTokens: 3000, reasoningEffort: "low" },
    others: [openrouter(0.1, 3000), nvidia(NVIDIA_FAST, 0.1, 2000), geminiLite(0.1, 3000)],
  },
  /** Writes one of the outputs of a spoken note. Groq first; each output is handed to a different writer. */
  "voice-worker": {
    primary: { provider: "groq", model: GROQ_MAIN, temperature: 0.3, maxOutputTokens: 4000, reasoningEffort: "low" },
    fallback: geminiLite(0.3, 2500),
    others: [openrouter(0.3, 4000), nvidia(NVIDIA_FAST, 0.3, 3000)],
  },
  /** Scores every draft from a spoken note. Always a separate call from any writer. Gemini first. */
  "voice-reviewer": {
    primary: { provider: "gemini", model: GEMINI_FLASH, temperature: 0, maxOutputTokens: 2500, thinking: "off" },
    fallback: { provider: "groq", model: GROQ_MAIN, temperature: 0, maxOutputTokens: 4000, reasoningEffort: "low" },
    others: [openrouter(0, 4000), nvidia(NVIDIA_FAST, 0, 3000), geminiLite(0, 4000)],
  },
  /** Reply Radar: sorts a morning's messages, and shares out a silent writer's drafts. Gemini first. */
  "radar-planner": {
    primary: { provider: "gemini", model: GEMINI_FLASH, temperature: 0.1, maxOutputTokens: 2500, thinking: "off" },
    fallback: { provider: "groq", model: GROQ_MAIN, temperature: 0.1, maxOutputTokens: 4000, reasoningEffort: "low" },
    others: [openrouter(0.1, 4000), nvidia(NVIDIA_FAST, 0.1, 2500), geminiLite(0.1, 4000)],
  },
  /** Drafts one reply. Each draft is pinned to one writer; Reply Radar itself decides who takes over. */
  "radar-worker": {
    primary: { provider: "groq", model: GROQ_MAIN, temperature: 0.5, maxOutputTokens: 3000, reasoningEffort: "low" },
    fallback: geminiLite(0.5, 1500),
    others: [openrouter(0.5, 3000), nvidia(NVIDIA_FAST, 0.5, 2000)],
  },
  /** Checks tone, facts and promises in every drafted reply. Gemini first. */
  "radar-reviewer": {
    primary: { provider: "gemini", model: GEMINI_FLASH, temperature: 0, maxOutputTokens: 3000, thinking: "off" },
    fallback: { provider: "groq", model: GROQ_MAIN, temperature: 0, maxOutputTokens: 4000, reasoningEffort: "low" },
    others: [openrouter(0, 4000), nvidia(NVIDIA_FAST, 0, 3000), geminiLite(0, 4000)],
  },
  /** Owner assistants (Monday Brief, Quiet-Hour Fill, Neighbor Swap, Proof report): plans the steps. Gemini first. */
  "assist-planner": {
    primary: { provider: "gemini", model: GEMINI_FLASH, temperature: 0.1, maxOutputTokens: 1500, thinking: "off" },
    fallback: { provider: "groq", model: GROQ_MAIN, temperature: 0.1, maxOutputTokens: 3000, reasoningEffort: "low" },
    others: [openrouter(0.1, 3000), nvidia(NVIDIA_FAST, 0.1, 2000), geminiLite(0.1, 3000)],
  },
  /** Writes one step. Each step is pinned to one writer; the engine decides who takes over. */
  "assist-worker": {
    primary: { provider: "groq", model: GROQ_MAIN, temperature: 0.4, maxOutputTokens: 3000, reasoningEffort: "low" },
    fallback: geminiLite(0.4, 2000),
    others: [openrouter(0.4, 3000), nvidia(NVIDIA_FAST, 0.4, 2500)],
  },
  /** Scores every step's output. A separate call from any writer. Gemini first. */
  "assist-reviewer": {
    primary: { provider: "gemini", model: GEMINI_FLASH, temperature: 0, maxOutputTokens: 2000, thinking: "off" },
    fallback: { provider: "groq", model: GROQ_MAIN, temperature: 0, maxOutputTokens: 3000, reasoningEffort: "low" },
    others: [openrouter(0, 3000), nvidia(NVIDIA_FAST, 0, 2500), geminiLite(0, 3000)],
  },
  /** "What customers keep saying": plans the reading of reviews, and shares out a silent writer's batches. Gemini first. */
  "themes-planner": {
    primary: { provider: "gemini", model: GEMINI_FLASH, temperature: 0.1, maxOutputTokens: 1500, thinking: "off" },
    fallback: { provider: "groq", model: GROQ_MAIN, temperature: 0.1, maxOutputTokens: 3000, reasoningEffort: "low" },
    others: [openrouter(0.1, 3000), nvidia(NVIDIA_FAST, 0.1, 2000), geminiLite(0.1, 3000)],
  },
  /** Tags one batch of reviews, or words the one fix. Pinned to a writer; the engine decides who takes over. */
  "themes-worker": {
    primary: { provider: "groq", model: GROQ_MAIN, temperature: 0, maxOutputTokens: 6000, reasoningEffort: "low" },
    fallback: geminiLite(0, 4000),
    others: [openrouter(0, 6000), nvidia(NVIDIA_FAST, 0, 4000)],
  },
  /** Scores the tags and the fix. A separate call from any writer. Gemini first. */
  "themes-reviewer": {
    primary: { provider: "gemini", model: GEMINI_FLASH, temperature: 0, maxOutputTokens: 2000, thinking: "off" },
    fallback: { provider: "groq", model: GROQ_MAIN, temperature: 0, maxOutputTokens: 3000, reasoningEffort: "low" },
    others: [openrouter(0, 3000), nvidia(NVIDIA_FAST, 0, 2500), geminiLite(0, 3000)],
  },
  /** Shopper and business tools: drafts an answer from directory records. Groq first. */
  "tool-writer": {
    primary: { provider: "groq", model: GROQ_MAIN, temperature: 0.3, maxOutputTokens: 4000, reasoningEffort: "low" },
    fallback: geminiLite(0.3, 2048),
    others: [openrouter(0.3, 4000), nvidia(NVIDIA_FAST, 0.3, 2048)],
  },
  /** Checks a tool's draft against the records. Always a separate call from the draft. Gemini first. */
  "tool-reviewer": {
    primary: { provider: "gemini", model: GEMINI_FLASH, temperature: 0, maxOutputTokens: 1000, thinking: "off" },
    fallback: { provider: "groq", model: GROQ_MAIN, temperature: 0, maxOutputTokens: 2000, reasoningEffort: "low" },
    others: [openrouter(0, 2000), nvidia(NVIDIA_FAST, 0, 1500), geminiLite(0, 1000)],
  },
  "healthcheck-gemini": {
    primary: { provider: "gemini", model: GEMINI_FLASH, temperature: 0, maxOutputTokens: 100, thinking: "off" },
    fallback: { provider: "gemini", model: GEMINI_LITE, temperature: 0, maxOutputTokens: 100 },
  },
  "healthcheck-groq": {
    primary: { provider: "groq", model: GROQ_MAIN, temperature: 0, maxOutputTokens: 200, reasoningEffort: "low" },
    fallback: { provider: "groq", model: GROQ_BACKUP, temperature: 0, maxOutputTokens: 100 },
  },
  "healthcheck-openrouter": {
    primary: openrouter(0, 600),
    fallback: { provider: "openrouter", model: OPENROUTER_BACKUP, temperature: 0, maxOutputTokens: 600 },
  },
  "healthcheck-nvidia": {
    primary: nvidia(NVIDIA_FAST, 0, 200),
    fallback: nvidia(NVIDIA_STRONG, 0, 200),
  },
};

export const AI_LIMITS = {
  /** One HTTP call. */
  timeoutMs: 40_000,
  /** Extra tries after the first for rate limits, 5xx, timeouts and network errors. */
  retries: 2,
  baseDelayMs: 700,
  maxDelayMs: 8_000,
  /** A provider that stopped answering is passed over for this long, then tried again. */
  cooldownMs: 60_000,
  /** The same for a rejected key or a spent quota, which won't fix itself quickly. */
  longCooldownMs: 600_000,
  /** Extra tries when a reply is not valid JSON or does not match its schema. */
  schemaRetries: 2,
};

export const DEFAULT_API_BASE: Record<AiProvider, string> = {
  gemini: "https://generativelanguage.googleapis.com",
  groq: "https://api.groq.com/openai",
  openrouter: "https://openrouter.ai/api",
  nvidia: "https://integrate.api.nvidia.com",
};
