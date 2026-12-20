import { z } from "zod";
import { supportsCustomerTools } from "@/lib/directory-place-id";

const placeId = z.string().max(80).refine(supportsCustomerTools, "This listing is unavailable for AI tools.");

export const customerToolRequest = z.discriminatedUnion("tool", [
  z.object({ tool: z.literal("match"), places: z.array(placeId).min(2).max(8), question: z.string().trim().min(5).max(300) }),
  z.object({ tool: z.literal("visit"), placeId, question: z.string().trim().min(5).max(300) }),
]);

export type CustomerToolRequest = z.infer<typeof customerToolRequest>;

export type EvidenceFact = { id: string; label: string; value: string; source?: string };

export type CustomerToolResult =
  | { tool: "match"; matches: { id: string; name: string; note: string; facts: EvidenceFact[] }[]; gap: string | null }
  | { tool: "visit"; status: "supported" | "unconfirmed"; answer: string; facts: EvidenceFact[]; followUp: string | null };
