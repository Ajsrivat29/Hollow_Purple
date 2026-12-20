import { DEFAULT_API_BASE, GEMINI_LITE, type ModelSpec } from "../../../config/ai-models.ts";

export interface GeminiKeys {
  gemini?: string | undefined;
  /** Every Gemini key that may take a call, `gemini` first. */
  geminiKeys?: string[] | undefined;
  openRouter?: string | undefined;
  geminiBaseUrl?: string | undefined;
}

/** GEMINI_API_KEY, then GEMINI_API_KEY_2 up to this number. */
export const MAX_GEMINI_KEYS = 20;
export type SpareGeminiKeyName = `GEMINI_API_KEY_${number}`;
export const SPARE_GEMINI_KEY_NAMES: SpareGeminiKeyName[] = Array.from({ length: MAX_GEMINI_KEYS - 1 }, (_, i) => `GEMINI_API_KEY_${i + 2}` as const);

/** Every Gemini key that is set, first one first. They are used in turn, so they must all be Free Tier. */
export function geminiKeyList(source: object = process.env): string[] {
  const values = source as Record<string, string | undefined>;
  const set = ["GEMINI_API_KEY", ...SPARE_GEMINI_KEY_NAMES].map((name) => values[name]?.trim());
  return [...new Set(set.filter((k): k is string => Boolean(k)))];
}

/** Free keys only: Gemini keys from Free Tier projects, and OpenRouter used with its free router. */
export function freeAiKeysFromEnv(): GeminiKeys & { geminiKeys: string[] } {
  const set = [process.env.GEMINI_OFFER_FREE_API_KEY?.trim(), ...geminiKeyList()];
  const geminiKeys = [...new Set(set.filter((k): k is string => Boolean(k)))];
  return {
    gemini: geminiKeys[0],
    geminiKeys,
    openRouter: process.env.OPENROUTER_API_KEY?.trim(),
  };
}

interface GeminiRequest {
  model: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
  read(payload: unknown): { text: string | null; truncated: boolean };
}

export function geminiRequest(
  keys: GeminiKeys,
  spec: Pick<ModelSpec, "model" | "maxOutputTokens" | "thinking"> & { temperature?: number },
  input: { system: string; prompt: string; json?: boolean },
): GeminiRequest {
  const base = keys.geminiBaseUrl ?? DEFAULT_API_BASE.gemini;
  const generationConfig: Record<string, unknown> = {
    temperature: spec.temperature,
    maxOutputTokens: spec.maxOutputTokens,
  };
  if (input.json) generationConfig.responseMimeType = "application/json";
  if (spec.thinking === "off") generationConfig.thinkingConfig = spec.model === GEMINI_LITE
    ? { thinkingLevel: "MINIMAL" }
    : { thinkingBudget: 0 };
  if (spec.thinking === "low") generationConfig.thinkingConfig = { thinkingLevel: "LOW" };

  return {
    model: spec.model,
    url: `${base}/v1beta/models/${encodeURIComponent(spec.model)}:generateContent`,
    headers: { "content-type": "application/json", "x-goog-api-key": keys.gemini ?? "" },
    body: {
      systemInstruction: { parts: [{ text: input.system }] },
      contents: [{ role: "user", parts: [{ text: input.prompt }] }],
      generationConfig,
    },
    read(payload: unknown) {
      const candidate = (payload as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[] })
        ?.candidates?.[0];
      const text = candidate?.content?.parts?.filter((part) => !part.thought && typeof part.text === "string")
        .map((part) => part.text).join("") || null;
      return { text, truncated: candidate?.finishReason === "MAX_TOKENS" };
    },
  };
}
