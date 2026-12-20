/**
 * How much a model may say, for Voice Inbox and Reply Radar: enough to be of
 * use, nothing that pads it out, and never a word about itself. The prompts ask
 * for this; this code holds when a model doesn't listen.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { addressedToAi, wordsOf } from "../voice/text.ts";

/** Fewest and most words for each thing a model writes. */
export const WORD_LIMITS = {
  todoTitle: [2, 12],
  todoDetail: [0, 25],
  supplyNote: [2, 25],
  voiceReply: [10, 80],
  post: [6, 55],
  radarReply: [10, 110],
  question: [5, 30],
} as const satisfies Record<string, readonly [number, number]>;
export type Speech = keyof typeof WORD_LIMITS;

const CALLED: Record<Speech, string> = {
  todoTitle: "a to-do title",
  todoDetail: "a to-do detail",
  supplyNote: "a supply note",
  voiceReply: "a reply",
  post: "a post",
  radarReply: "a reply",
  question: "the question",
};

/** Worded for the model, which is asked again with this. */
export function lengthProblem(text: string, speech: Speech): string | null {
  const [min, max] = WORD_LIMITS[speech];
  const count = wordsOf(text).length;
  if (count < min) return `too short: ${CALLED[speech]} needs at least ${min} words, enough to be of use`;
  return count > max ? `too long: keep ${CALLED[speech]} to ${max} words at most and cut what adds nothing` : null;
}

/** The writer talking about itself, its instructions or its workings inside text meant for a person. */
const SELF_TALK = [
  /\bas an? (?:ai|a\.i\.|language model|virtual assistant|assistant)\b/i,
  /\bhere(?:'s| is) (?:a|an|the|your|my) (?:\w+ )?(?:draft|reply|response|post|version)\b/i,
  /\b(?:this|my) draft\b/i,
  /\b(?:the|our|your) (?:business |shop )?profile\b/i,
  /\b(?:according to|based on|as stated in|as per|per) (?:the|my|your) (?:message|transcript|note|instructions|information (?:provided|given))\b/i,
  /\bthe transcript\b/i,
  /\bi(?:'m| am) not (?:able|allowed|permitted|authori[sz]ed) to\b/i,
  /(?:^|\n|[.!?])\s*(?:note|explanation|reasoning|disclaimer)\s*:/i,
  /\(\s*(?:note|n\.b\.)\b/i,
];
/** A reply is the shop's own words; its writer doesn't stand outside the shop. */
const THIRD_PERSON = /\bthe (?:shop |business |bakery |store )?owner\b/i;
/** Phrases that make a short note long and say nothing. */
const PADDING =
  /\b(?:i hope this (?:e-?mail|message|note) finds you well|do not hesitate to|don't hesitate to|at your earliest convenience|please be advised|we trust this (?:e-?mail|message)|taking the time out of your busy)\b/i;

export const sentencesIn = (text: string) =>
  text
    .replace(/\b(Mr|Mrs|Ms|Mx|Dr|St)\./g, "$1\u0001")
    .replace(/\b([ap])\.m\./gi, "$1m")
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/\u0001/g, ".").trim())
    .filter(Boolean);

function saysTwice(text: string): boolean {
  const seen = sentencesIn(text).map((s) => wordsOf(s)).filter((w) => w.length >= 4).map((w) => w.join(" "));
  return new Set(seen).size < seen.length;
}

export function talkProblem(text: string): string | null {
  const plain = text.replace(/’/g, "'");
  if (SELF_TALK.some((p) => p.test(plain))) return "say only what the reader needs: nothing about drafts, profiles, instructions or being an AI";
  if (THIRD_PERSON.test(plain)) return "write as the shop, with I or we; never speak of “the owner”";
  if (PADDING.test(plain)) return "cut filler phrases that say nothing";
  return saysTwice(plain) ? "don’t say the same thing twice" : null;
}

const COMMON = new Set(
  (
    "about after again also been before best come could does doing done each even ever from good great have hello here hope just know like love make many more much must need next only other please " +
    "really regards said same should some still sure take thank thanks that their them then there these they thing this those through today very want wanted well were what when where which while will " +
    "wish with would your yours asked asking called calling emailed messaged texted customer someone anyone"
  ).split(" "),
);

/** The words that carry a text's subject, cut to a stem so "cater" and "catering" meet. */
const stems = (text: string) => new Set(wordsOf(text).filter((w) => w.length >= 4 && !COMMON.has(w)).map((w) => w.slice(0, 4)));

/** False when what was written has no word in common with what it answers. */
export function onTopic(reply: string, theirs: string): boolean {
  const wanted = stems(theirs);
  if (!wanted.size) return true;
  const said = stems(reply);
  return [...wanted].some((s) => said.has(s));
}

/** Whether a reply deals with a thing that was asked, even if only to say it will be looked into. */
const DEALS_WITH = {
  price: /\b(?:pric\w*|cost\w*|quot\w+|estimates?|budget|rates?|charg\w+|fees?|total)\b|\$\s?\d/i,
  time: /\b(?:date|time|timing|day|days|when|schedul\w+|availab\w*|slot|appointment|deliver\w*|hours?|open\w*|closed|noon|morning|afternoon|evening|tonight|today|tomorrow|week\w*|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday|book\w*|reserv\w+|table)\b/i,
  refund: /\b(?:request\w*|asked|asking|look(?:ing)? (?:in)?to|what happened|make (?:this|it|things) right|put (?:this|it|things) right|sort (?:this|it) out)\b/i,
  care: /\b(?:sorry|apolog\w+|understand\w*|(?:thank you|thanks) for (?:telling|letting|sharing|bringing|raising|flagging))\b/i,
};
export type Asked = keyof typeof DEALS_WITH;
export const dealsWith = (reply: string, asked: Asked) => DEALS_WITH[asked].test(reply.replace(/’/g, "'"));

const FILL = new Set("a an the and or of to for in on at is are was were be it its this that we i you our your with as so".split(" "));

/** A second line that only says the first again. */
export function repeatsTitle(detail: string, title: string): boolean {
  const mine = wordsOf(detail).filter((w) => !FILL.has(w));
  if (!mine.length) return false;
  const theirs = new Set(wordsOf(title).map((w) => w.slice(0, 4)));
  return mine.filter((w) => theirs.has(w.slice(0, 4))).length / mine.length >= 2 / 3;
}

const REASON_WORDS = 20;

/**
 * A reviewer's reason, fit to show beside a draft: short, and carrying no link,
 * contact, price or order to the AI, since the reviewer read a stranger's words.
 */
export function shownReason(problem: string): string | null {
  const text = problem.replace(/[\u0000-\u001F]+/g, " ").replace(/\s+/g, " ").trim();
  if (!text || /https?:|www\.|@|\$|\[(?:email|phone|link)|\b\d{3}[\s.-]?\d{4}\b/i.test(text) || addressedToAi(text) || SELF_TALK.slice(0, 3).some((p) => p.test(text))) return null;
  const words = text.split(" ");
  return words.length <= REASON_WORDS ? text : `${words.slice(0, REASON_WORDS).join(" ")}…`;
}
