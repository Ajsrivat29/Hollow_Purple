/**
 * The model calls behind the shopper and business tools: one job drafts, another
 * checks the draft. Both go through the shared AI client, so any configured free
 * provider can take them, Gemini keys are used in turn, and a provider that is
 * limited or down hands its job to the next.
 */
import { z } from "zod";

import type { AiRole } from "@/config/ai-models";
import { AiUnavailableError, type AiClient } from "@/lib/server/ai/providers";
import { HttpError } from "@/lib/server/sites/http";

export type ToolModel = (instructions: string, data: unknown, schema?: z.ZodType) => Promise<unknown>;

const anyObject = z.record(z.string(), z.unknown());

/** `reserve` is asked before every model job and throws when the day's allowance is gone. */
export function createToolModels(client: AiClient | null, reserve: () => void | Promise<void>, signal?: AbortSignal): { draft: ToolModel; review: ToolModel } {
  if (!client) throw new HttpError(503, "AI_NOT_CONFIGURED", "AI tools aren’t available on this server yet.");
  const job = (role: AiRole): ToolModel => async (system, data, schema = anyObject) => {
    if (signal?.aborted) throw new HttpError(503, "AI_UNAVAILABLE", "That request was interrupted.");
    await reserve();
    try {
      const result = await client.generateJson({ role, system, prompt: JSON.stringify(data), schema, timeoutMs: 15_000 });
      return result.data;
    } catch (error) {
      if (!(error instanceof AiUnavailableError)) throw error;
      const tried = error.failures.filter((f) => !f.endsWith("not configured"));
      if (tried.length && tried.every((f) => /(BAD_JSON|TRUNCATED|EMPTY)$/.test(f))) {
        throw new HttpError(422, "CHECKS_FAILED", "The AI’s draft didn’t pass our checks. Try again, or word it differently.");
      }
      if (tried.length && tried.every((f) => f.endsWith("RATE_LIMITED"))) {
        throw new HttpError(429, "RATE_LIMITED", "The free AI services have reached their usage limits. Try again later.");
      }
      throw new HttpError(503, "AI_UNAVAILABLE", "The AI service is temporarily unavailable. Try again shortly.");
    }
  };
  return { draft: job("tool-writer"), review: job("tool-reviewer") };
}
