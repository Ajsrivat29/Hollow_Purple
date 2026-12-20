/**
 * Used only when no AI key is set up at all, so the card still works for people
 * running the app without keys. Always labelled as fixed rules.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { themesFor, type THEME_PACKS } from "../../themes/types.ts";
import type { Tag } from "./count.ts";
import { findQuote, type Review } from "./reviews.ts";

const WORDS: Record<string, RegExp> = {
  service_speed: /\b(quick|quickly|fast|speedy|in and out|moves fast)\b/i,
  staff_friendliness: /\b(staff|team|friendly|helpful|kind|rude|pharmacist|listen)\b/i,
  price: /\b(price|prices|pricey|expensive|overpriced|cheap|value)\b/i,
  quality: /\b(quality|fresh|delicious|tasty|stale|bland|excellent)\b/i,
  cleanliness: /\b(clean|spotless|dirty|messy|hygiene)\b/i,
  wait_time: /\b(wait|waits|waiting|waited|line|queue|delay)\b/i,
  parking: /\bparking\b/i,
  availability: /\b(sold out|out of stock|not much left|ran out)\b/i,
  atmosphere: /\b(atmosphere|cozy|cosy|ambiance|loud|noisy|cramped)\b/i,
  results: /\b(cut|colou?r|style|results?)\b/i,
  booking: /\b(appointment|booking|booked)\b/i,
  selection: /\b(selection|variety|choice)\b/i,
  returns: /\b(return|refund|exchange)\b/i,
  explanations: /\b(explain|explained|clear)\b/i,
  communication: /\b(call|called|reply|update)\b/i,
  reliability: /\b(on time|turned up|showed up|promised)\b/i,
};

const GRIPE = /\b(long|slow|hassle|hard|expensive|overpriced|sold out|not much left|late|dirty|rude|nobody|delay|waited)\b/i;

export function tagByRules(review: Review, group: keyof typeof THEME_PACKS | null): Tag[] {
  const out: Tag[] = [];
  for (const sentence of review.text.split(/(?<=[.!?])\s+/)) {
    const quote = findQuote(review.text, sentence);
    if (!quote) continue;
    const sentiment = review.rating <= 3 || GRIPE.test(sentence) ? "complaint" : "praise";
    for (const theme of themesFor(group)) {
      if (WORDS[theme]?.test(sentence) && !out.some((t) => t.theme === theme)) out.push({ theme, sentiment, quote });
    }
  }
  return out.slice(0, 3);
}

const FIXES: Record<string, string> = {
  service_speed: "Look at where orders slow down and try one change to speed them up.",
  staff_friendliness: "Talk through these reviews with your team and agree on how to greet every customer.",
  price: "Check these reviews against your prices and say clearly what customers get for them.",
  quality: "Read these reviews with whoever makes the product and agree on one thing to check each day.",
  cleanliness: "Set a simple cleaning check for the spots these reviews mention.",
  wait_time: "Look at your busiest times and plan extra help or a way to order ahead for them.",
  parking: "Tell customers where to park nearby on your listing and your website.",
  availability: "Check what runs out first and plan to make or order more of it.",
  atmosphere: "Walk through your space with these reviews in hand and fix the easiest discomfort first.",
};

export const fixByRules = (theme: string) => FIXES[theme] ?? "Read the linked reviews and pick one change you can try this week.";
