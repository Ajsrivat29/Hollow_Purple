import { z } from "zod";
import { DIRECTORY_PLACE_ID } from "@/lib/directory-place-id";

export const partnershipGoals = {
  weekday: "Bring in more weekday customers",
  regulars: "Introduce regulars to another local shop",
  event: "Plan a small neighborhood event",
} as const;

export const directoryBusinessId = z.string().max(60).regex(DIRECTORY_PLACE_ID);

export const businessToolRequest = z.discriminatedUnion("tool", [
  z.object({ tool: z.literal("partner"), businessId: directoryBusinessId, goal: z.enum(["weekday", "regulars", "event"]) }),
  z.object({
    tool: z.literal("promotion"),
    businessId: directoryBusinessId,
    offer: z.string().trim().min(5).max(150),
    availability: z.string().trim().min(3).max(100),
    restrictions: z.string().trim().max(150),
  }),
]);

export type BusinessToolRequest = z.infer<typeof businessToolRequest>;

export type BusinessToolResult =
  | { tool: "promotion"; post: string }
  | {
    tool: "partner";
    partner: { name: string; category: string | null; address: string; meters: number; directionsUrl: string };
    idea: string;
    pitch: string;
  };
