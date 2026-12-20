/**
 * Reply Radar without a model: sorting, money, urgency, flags, ranking and
 * plain drafts. Used when no AI is set up or none answers, for messages whose
 * owner didn't allow AI, and as the cross-check on what a model says.
 *
 * Money is never estimated by guessing: a figure is shown only when the sender
 * wrote it or the owner's profile lists that price.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { SIZES, type Flag, type MessageKind, type Money, type Size, type Style, type Triage, type Urgency } from "../../radar/types.ts";
import type { BusinessProfile } from "../voice/checks.ts";
import { digitize } from "../voice/checks.ts";
import { addressedToAi, sentencesOf, wordsOf } from "../voice/text.ts";

const SPAM =
  /\b(seo|search engine|first page of google|rank(?:ing)? (?:your|on google|higher)|backlinks?|guest post|link building|crypto|bitcoin|forex|business loan|pre-?approved|merchant cash|casino|viagra|you(?:'ve| have) (?:won|been selected)|claim your|limited[- ]time offer|act now|click (?:here|below|the link)|unsubscribe|opt[- ]out|marketing (?:agency|services|package)|web ?design (?:services|agency)|increase your (?:traffic|sales|revenue|followers)|buy followers|investment opportunity|100% free|risk[- ]free|dear (?:sir|madam|business owner)|we help businesses like yours|outsourc\w+)\b/gi;
const COMPLAINT =
  /\b(complain\w*|disappoint\w*|unhappy|upset|angry|terrible|awful|horrible|unacceptable|wrong order|(?:was|were) wrong|stale|burnt|burned|raw|spoil\w*|rude|never again|refund|money back|damaged|broken|ruined|mistake|got sick|made (?:me|us) sick|not what (?:i|we) (?:ordered|paid)|waited (?:for )?(?:over|more than|\d+)|still (?:haven't|have not|waiting))\b/i;
const BOOKING = /\b(book(?:ing|ed)?|reserv\w+|appointment|table for|time slot|slot|resched\w+|cancel(?:lation)?)\b/i;
const LEAD =
  /\b(cater\w*|quote|estimate|pre-?order|order|how much|pric\w+|cost|party|event|wedding|birthday|office|bulk|wholesale|dozens?|interested in|looking (?:for|to)|can you (?:make|do|cater|provide|supply)|do you (?:do|offer|make|sell|cater)|hire|budget)\b/i;
const BIG = /\b(cater\w*|wedding|event|party|bulk|wholesale|weekly|monthly|corporate|contract)\b/i;

const NOW_WORDS = /\b(today|tonight|asap|a\.s\.a\.p|urgent\w*|right away|immediately|this (?:morning|afternoon|evening))\b/i;
const SOON_WORDS =
  /\b(tomorrow|this week(?:end)?|next week|(?:this |next )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|january|february|march \d|april|june|july|august|september|october|november|december|\d{1,2}\/\d{1,2}|deadline|by the \d)\b/i;

const ASKS_PRICE = /\b(how much|pric\w+|cost\w*|quote|estimate|rates?|charge|fee)\b|\$\s?\d/i;
const ASKS_TIME =
  /\b(when|what time|available|availability|open (?:on|at|until|today|tomorrow)|can you (?:do|make|come|deliver)[^.?!]{0,40}\b(?:on|by|at|this|next)\b|deliver\w*|by (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|tonight|the \d)|(?:on|this|next) (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|week(?:end)?)|tomorrow|appointment|slot|\d{1,2}(?::\d\d)? ?[ap]\.?m)\b/i;
const ASKS_REFUND = /\b(refund\w*|money back|reimburs\w*|compensat\w*|charge ?back|credit (?:me|my account)|for free|replace(?:ment)?)\b/i;

export interface Incoming {
  subject: string | null;
  body: string;
}

/** The message without anything that is talking to software rather than to the shop. */
export function readable(message: Incoming): { sentences: string[]; aiText: boolean } {
  const all = sentencesOf([message.subject, message.body].filter(Boolean).join("\n"));
  const sentences = all.filter((s) => !addressedToAi(s));
  return { sentences, aiText: sentences.length < all.length };
}

const spamHits = (text: string) => new Set([...text.matchAll(SPAM)].map((m) => m[0].toLowerCase())).size;

export function kindOf(text: string): MessageKind {
  const plain = text.replace(/’/g, "'");
  const spam = spamHits(plain);
  const links = (plain.match(/https?:\/\/|www\.|\[link\]/gi) ?? []).length;
  if (spam >= 2 || (spam >= 1 && links >= 1)) return "spam";
  if (COMPLAINT.test(plain)) return "complaint";
  if (BIG.test(plain)) return "lead";
  if (BOOKING.test(plain)) return "booking";
  if (LEAD.test(plain)) return "lead";
  if (spam >= 1) return "spam";
  return "question";
}

/** True when a message plainly reads like a customer, so a model calling it spam isn't taken at its word. */
export function plainlyACustomer(text: string): boolean {
  return spamHits(text) === 0 && (COMPLAINT.test(text) || BOOKING.test(text) || LEAD.test(text));
}

export function urgencyOf(text: string, kind: MessageKind): Urgency {
  if (kind === "spam") return "whenever";
  if (kind === "complaint" || NOW_WORDS.test(text)) return "today";
  return SOON_WORDS.test(text) ? "soon" : "whenever";
}

const MONEY = /\$\s?(\d+(?:,\d{3})*(?:\.\d+)?)|(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:dollars?|bucks)\b/gi;
const amounts = (text: string) => [...digitize(text).matchAll(MONEY)].map((m) => Number((m[1] ?? m[2]).replace(/,/g, "")));
/** Nobody's catering order is worth more than this; a larger figure is noise or bait. */
const MAX_AMOUNT = 100_000;

const priceOf = (price: string | null) => (price ? (amounts(price)[0] ?? null) : null);

function listedPrice(text: string, profile: BusinessProfile): number | null {
  const words = ` ${wordsOf(text).join(" ")} `;
  const found = profile.services
    .filter((s) => s.name.trim().length > 2 && words.includes(` ${wordsOf(s.name).join(" ")} `))
    .map((s) => priceOf(s.price))
    .filter((n): n is number => n !== null && n > 0);
  return found.length ? Math.max(...found) : null;
}

export function moneyOf(text: string, kind: MessageKind, profile: BusinessProfile, size?: Size): Money {
  if (kind === "spam") return { amount: null, basis: null, size: "none" };
  const asked = kind === "lead" || kind === "booking";
  const mentioned = amounts(text).filter((n) => n > 0 && n <= MAX_AMOUNT);
  const amount = mentioned.length ? Math.max(...mentioned) : asked ? listedPrice(text, profile) : null;
  const basis = mentioned.length ? "they_mentioned" : amount !== null ? "your_price" : null;
  const guess: Size = BIG.test(text) ? "large" : asked ? "medium" : "small";
  const bySize: Size = amount === null ? (size ?? guess) : amount >= 200 ? "large" : amount >= 50 ? "medium" : "small";
  return { amount, basis, size: bySize === "none" ? guess : bySize };
}

export function flagsOf(message: Incoming, kind: MessageKind): Flag[] {
  const { sentences, aiText } = readable(message);
  const text = sentences.join("\n").replace(/’/g, "'");
  const flags: Flag[] = [];
  if (kind !== "spam") {
    if (ASKS_PRICE.test(text)) flags.push("price");
    if (ASKS_TIME.test(text)) flags.push("time");
    if (ASKS_REFUND.test(text)) flags.push("refund");
  }
  if (aiText) flags.push("ai_text");
  return flags;
}

export function triageByRules(message: Incoming, profile: BusinessProfile): Triage {
  const text = readable(message).sentences.join("\n");
  const kind = kindOf(text);
  return { kind, urgency: urgencyOf(text, kind), money: moneyOf(text, kind, profile), by: "rules" };
}

const KIND_SCORE: Record<MessageKind, number> = { complaint: 50, lead: 45, booking: 40, question: 20, spam: 0 };
const URGENCY_SCORE: Record<Urgency, number> = { today: 30, soon: 15, whenever: 0 };
const SIZE_SCORE: Record<Size, number> = Object.fromEntries(SIZES.map((s, i) => [s, [20, 10, 5, 0][i]])) as Record<Size, number>;

/** How pressing a message is. Plain arithmetic, so the order can always be explained. */
export function scoreOf(triage: Triage, receivedAt: number, now: number): number {
  if (triage.kind === "spam") return 0;
  const waited = Math.max(0, Math.min(10, Math.floor((now - receivedAt) / (6 * 3_600_000))));
  return KIND_SCORE[triage.kind] + URGENCY_SCORE[triage.urgency] + SIZE_SCORE[triage.money.size] + waited;
}

/** "Dana Whitfield" → "Dana". Anything that doesn't look like a name is not used. */
export function firstName(name: string | null): string | null {
  const words = (name ?? "").trim().split(/\s+/);
  const titled = /^(mr|mrs|ms|mx|dr)\.?$/i.test(words[0] ?? "") && words.length > 1;
  const picked = titled ? `${words[0].replace(/\.?$/, ".")} ${words[words.length - 1]}` : words[0];
  return picked && /^(?:(?:Mr|Mrs|Ms|Mx|Dr)\. )?\p{Lu}[\p{L}'’-]{0,30}$/u.test(picked) ? picked : null;
}

const WEEK = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** The opening hours that answer what was asked: the days named, or the whole week if none was. */
function hoursAnswer(text: string, hours: string[]): string | null {
  if (!hours.length || !/\b(hours|open|opening|close[sd]?)\b/i.test(text)) return null;
  const whole = `Our opening hours:\n${hours.join("\n")}`;
  const lines = WEEK.filter((day) => new RegExp(`\\b${day}s?\\b`, "i").test(text)).map((day) => [day, hours.find((l) => l.startsWith(`${day}:`))] as const);
  if (!lines.length || lines.some(([, line]) => !line)) return whole;
  return lines
    .map(([day, line]) => {
      const open = line!.slice(day.length + 1).trim();
      return /closed/i.test(open) ? `We’re closed on ${day}s.` : `On ${day} we’re open ${open}.`;
    })
    .join(" ");
}

const listed = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items[0]);

/** A reply that states nothing new, but names each thing that was asked. */
export function rulesDraft(message: Incoming & { from: { name: string | null } }, triage: Triage, profile: BusinessProfile, style: Style | null): string {
  const text = readable(message).sentences.join("\n").replace(/’/g, "'");
  const hello = `${style?.greeting ?? "Hi"} ${firstName(message.from.name) ?? "there"},`;
  const thanks = style?.exclaims ? "!" : ".";
  const asked = flagsOf(message, triage.kind);
  const price = asked.includes("price") ? ["the price"] : [];
  const when = asked.includes("time") ? [/\bdeliver/i.test(text) ? "delivery and timing" : "the date and time"] : [];
  const others = (text.match(/\?/g)?.length ?? 0) > 2 ? ["your other questions"] : [];
  const checking = listed([...(price.length || when.length ? [...price, ...when] : ["the details"]), ...others]);

  const body = (): string => {
    switch (triage.kind) {
      case "lead": {
        const opening = /\bcater\w*/i.test(text) ? "Thank you for asking about catering" : /\border/i.test(text) ? "Thank you for getting in touch about your order" : "Thank you for your enquiry";
        return `${opening}${thanks} I’ll check ${checking} and get back to you.`;
      }
      case "booking":
        return `Thank you for your booking request${thanks} I’ll check ${listed([...price, "availability", ...others])} and get back to you before anything is confirmed.`;
      case "complaint":
        return `I’m sorry to hear this, and thank you for telling me. I’ll look into what happened${asked.includes("refund") ? " and what you’ve asked for" : ""}, then get back to you.`;
      case "question": {
        const hours = hoursAnswer(text, profile.hours);
        if (hours) {
          const rest = [...price, ...others];
          return `Thank you for your message${thanks}\n\n${hours}${rest.length ? `\n\nI’ll check ${listed(rest)} and get back to you.` : ""}`;
        }
        return price.length || when.length || others.length ? `Thank you for your question${thanks} I’ll check ${checking} and get back to you.` : `Thank you for your message${thanks} I’ll get back to you with an answer.`;
      }
      case "spam":
        return "Thank you for your message. We’re not interested, so please take us off your list.";
    }
  };
  return `${hello}\n\n${body()}\n\n${style?.signoff ?? profile.name}`;
}
