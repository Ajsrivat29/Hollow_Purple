/**
 * A well-behaved fake for the "What customers keep saying" roles. Its tagging is
 * plain keyword matching over the reviews each prompt carries, so tests know
 * exactly which reviews should be counted. Tests override one role at a time to
 * make it misbehave.
 */
import type { FakeCall, FakeReply } from "./fake-ai";
import { approveAll, planFor, splitFor } from "./fake-assist";

export const WORDS: Record<string, RegExp> = {
  wait_time: /\b(wait|waited|line|queue)\b/i,
  parking: /\bparking\b/i,
  price: /\b(price|prices|expensive)\b/i,
  staff_friendliness: /\b(friendly|staff|team)\b/i,
  quality: /\b(fresh|delicious|best)\b/i,
  cleanliness: /\b(clean|spotless)\b/i,
  availability: /\b(sold out)\b/i,
};

const block = (prompt: string, tag: string) => new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`).exec(prompt)?.[1] ?? "";

export interface Sent {
  id: string;
  stars: number;
  text: string;
}

export const reviewsIn = (call: FakeCall): Sent[] => {
  const found = block(call.prompt, "reviews");
  return found ? (JSON.parse(found) as Sent[]) : [];
};
export const themeIdsIn = (call: FakeCall) => [...block(call.prompt, "themes").matchAll(/^([a-z_]+):/gm)].map((m) => m[1]);

export type Job = "tag" | "check" | "fix";
export const jobOf = (call: FakeCall): Job => (call.system.startsWith("You suggest ONE thing") ? "fix" : call.system.startsWith("You give a second") ? "check" : "tag");

export function tagsFor(review: Sent, themes: string[]) {
  const tags: { theme: string; sentiment: string; quote: string }[] = [];
  for (const sentence of review.text.split(/(?<=[.!?])\s+/)) {
    for (const theme of themes) {
      if (!WORDS[theme]?.test(sentence) || tags.some((t) => t.theme === theme)) continue;
      tags.push({ theme, sentiment: review.stars >= 4 ? "praise" : "complaint", quote: sentence.replace(/[.!?]+$/, "") });
    }
  }
  return tags.slice(0, 3);
}

export const readingFor = (call: FakeCall) => ({ reviews: reviewsIn(call).map((r) => ({ id: r.id, tags: tagsFor(r, themeIdsIn(call)) })) });

export const SUGGESTION = "Try an order-ahead option so customers can skip the line at busy moments.";

export function themesWellBehaved(call: FakeCall): FakeReply {
  if (call.role === "themes-planner") return { json: planFor(call) };
  if (call.role === "assist-split") return splitFor(call);
  if (call.role === "themes-worker") return { json: jobOf(call) === "fix" ? { suggestion: SUGGESTION } : readingFor(call) };
  if (call.role === "themes-reviewer") return approveAll(call);
  return { status: 500 };
}
