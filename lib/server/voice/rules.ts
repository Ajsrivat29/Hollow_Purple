/**
 * Voice Inbox without a model: plain rules that sort the owner's own sentences.
 * Used when no AI key is set up, when every provider fails, and in place of any
 * AI draft the checks or the reviewer won't accept. Everything here is either
 * the owner's words or a fixed sentence that states nothing new.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { ITEM_KINDS, ITEM_TITLE_MAX, type ItemKind, type Priority } from "../../voice/types.ts";
import { meaningfulWords } from "./text.ts";

/** An output before ids, statuses and scores are added. Sentences are numbered from 1. */
export interface Draft {
  kind: ItemKind;
  title: string;
  text: string;
  priority: Priority | null;
  from: number[];
}

export const SIGNALS = {
  supply: /\b(sold out|ran out|run out|running out|out of|running low|low on|almost out|nearly out|restock|re-stock|reorder|re-order|need(?:s|ed)? more|order(?:ing)? more|supplier|supplies|delivery|stock)\b/i,
  reply: /\b(customer|client|lead|asked|asking|inquir\w*|enquir\w*|called|emailed|messaged|texted|wants? to (?:know|book|order)|catering|booking|reservation|appointment|quote|complain\w*|get back to)\b/i,
  todo: /\b(need(?:s)? to|have to|has to|remember|don't forget|do not forget|must|should|call|email|text|order|fix|clean|pay|schedule|prep\w*|bake|make|check|follow up|get back|tomorrow|tonight)\b/i,
};
const SOLD_OUT = /\b(sold out|ran out(?: of)?|all gone)\b/i;

const TITLED = /\b(?:Mr|Mrs|Ms|Mx|Dr)\.?\s+\p{Lu}[\p{L}'’-]+/gu;
/** The sentence is about somebody new, not more about the last person. */
const SOMEONE_ELSE = /\b(?:(?:a|an|another)\s+(?:woman|man|lady|guy|customer|client|lead|person|family|couple)|someone|somebody)\b/i;

const namesIn = (sentence: string) => [...new Set([...sentence.matchAll(TITLED)].map(([found]) => found.replace(/['’]s$/, "").replace(/\s+/g, " ")))];

interface Person {
  /** Null when the note doesn't name exactly one for them: nobody is guessed at. */
  name: string | null;
  from: { text: string; n: number }[];
}

/** Who to write back to. A sentence that names nobody new carries on about the last person. */
function people(found: { text: string; n: number }[], sentences: string[]): Person[] {
  const out: Person[] = [];
  for (const s of found) {
    const original = sentences[s.n - 1];
    const names = namesIn(original);
    const last = out.at(-1);
    const named = names.length === 1 ? names[0] : null;
    if (last && !SOMEONE_ELSE.test(original) && names.length < 2 && (!named || !last.name || named === last.name)) {
      last.name ??= named;
      last.from.push(s);
    } else out.push({ name: named, from: [s] });
  }
  return out.slice(0, 3);
}

const UPSET = /\b(complain\w*|wrong|upset|unhappy|disappointed|angry|stale|refund)\b/i;
const PRICED = /\b(price|prices|how much|quote|cost)\b/i;
const TOPICS: [RegExp, string][] = [
  [/\bcater\w*/i, " about catering"],
  [/\bwedding cake/i, " about a wedding cake"],
  [/\bcakes?\b/i, " about a cake"],
  [/\border/i, " about your order"],
  [/\b(?:booking|book a|reservation|appointment|table)\b/i, " about your booking"],
];

/** A reply that says what it is about, and states nothing the owner didn't. */
function replyText(person: Person, business: string): string {
  const theirs = person.from.map((s) => s.text).join(" ");
  const hello = `Hi ${person.name ?? "there"},`;
  if (UPSET.test(theirs)) return `${hello} I’m sorry about the trouble, and thank you for telling us. I’ll look into it and follow up with you.\n\n${business}`;
  const topic = TOPICS.find(([pattern]) => pattern.test(theirs))?.[1] ?? "";
  return `${hello} thanks for getting in touch with ${business}${topic}. I’ll check ${PRICED.test(theirs) ? "the price and the details" : "the details"} and follow up with you.\n\n${business}`;
}

const matching = (sentences: string[], pattern: RegExp) =>
  sentences.map((text, i) => ({ text: text.replace(/’/g, "'"), n: i + 1 })).filter((s) => pattern.test(s.text));

export const heardSignals = (sentences: string[]) => ITEM_KINDS.some((k) => k !== "post" && matching(sentences, SIGNALS[k]).length > 0);

/** A short, vague note gets one question instead of a made-up list. */
export const tooVague = (note: string, sentences: string[]) => !heardSignals(sentences) && meaningfulWords(note).length < 6;

export const DEFAULT_QUESTION = "What would you like me to do with that? For example: something to do, something to restock, or someone to reply to.";

const JOINING = /^(?:(?:and then|and also|also|oh and|and|plus|so|um+|uh+)[,\s]+)+/i;
const REMINDING = /^(?:(?:please\s+)?remind me to|(?:i|we) (?:need|have|ought) to|(?:i|we) (?:should|must|gotta)|(?:don't|do not) forget to|remember to)\s+/i;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The owner's sentence as a task. A long one keeps its first part as the title, and nothing said is lost. */
function asTask(sentence: string): { title: string; text: string } {
  const said = capital(sentence.replace(JOINING, "").replace(REMINDING, "").replace(/[.!?]+$/, "").trim());
  const comma = said.indexOf(", ");
  const head = said.slice(0, comma);
  if (said.split(/\s+/).length > 12 && comma > 0 && head.split(/\s+/).length >= 4 && head.length <= ITEM_TITLE_MAX) {
    return { title: head, text: capital(said.slice(comma + 2)) };
  }
  if (said.length <= ITEM_TITLE_MAX) return { title: said, text: "" };
  return { title: `${said.slice(0, ITEM_TITLE_MAX - 1).replace(/\s+\S*$/, "")}…`, text: said.slice(0, 600) };
}

export function rulesDrafts(kind: ItemKind, sentences: string[], business: { name: string; closedTomorrow: boolean }): Draft[] {
  if (kind === "todo") {
    let found = matching(sentences, new RegExp(`${SIGNALS.todo.source}|${SIGNALS.supply.source}|${SIGNALS.reply.source}`, "i"));
    if (!found.length) found = sentences.slice(0, 3).map((text, i) => ({ text, n: i + 1 }));
    const rank: Record<Priority, number> = { high: 0, medium: 1, low: 2 };
    return found
      .slice(0, 8)
      .map((s): Draft => ({ kind, ...asTask(s.text), priority: SIGNALS.reply.test(s.text) || SOLD_OUT.test(s.text) ? "high" : "medium", from: [s.n] }))
      .sort((a, b) => rank[a.priority!] - rank[b.priority!]);
  }
  if (kind === "supply") {
    return matching(sentences, SIGNALS.supply)
      .slice(0, 6)
      .map((s) => ({ kind, title: SOLD_OUT.test(s.text) ? "Sold out" : "Check stock", text: s.text.slice(0, 600), priority: null, from: [s.n] }));
  }
  if (kind === "reply") {
    return people(matching(sentences, SIGNALS.reply), sentences).map(
      (person): Draft => ({ kind, title: `Reply to ${person.name ?? "the person you mentioned"}`, text: replyText(person, business.name), priority: null, from: person.from.slice(0, 4).map((s) => s.n) }),
    );
  }
  const soldOut = matching(sentences, SOLD_OUT);
  const thanks = `Thanks for stopping by ${business.name}!`;
  const gone = soldOut.length ? " Some things sold out." : "";
  const next = business.closedTomorrow ? " See you soon." : " Come see us tomorrow.";
  return [{ kind, title: "Post for tomorrow", text: `${thanks}${gone}${next}`, priority: null, from: soldOut.slice(0, 3).map((s) => s.n) }];
}

/** One output to write, and the sentences it draws on. */
export interface Step {
  kind: ItemKind;
  focus: string;
  from: number[];
}

/** Which sentences each output would draw on. Always a to-do list and a post. */
export function rulesPlan(sentences: string[]): Step[] {
  const all = sentences.map((_, i) => i + 1);
  return ITEM_KINDS.flatMap((kind): Step[] => {
    if (kind === "todo" || kind === "post") return [{ kind, focus: "", from: all }];
    const from = matching(sentences, SIGNALS[kind]).map((s) => s.n);
    return from.length ? [{ kind, focus: "", from }] : [];
  });
}
