/**
 * What a reply drafted by a model may say. Only the business profile vouches for
 * facts: the customer's message is somebody else's words, so a price, time,
 * refund or "you're booked" that only they wrote is never repeated as ours.
 *
 * Code catches the stated shapes. Meaning is the reviewer's job, and nothing is
 * sent until the owner taps.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import type { Style } from "../../radar/types.ts";
import { sentencesIn } from "../ai/plain-speech.ts";
import { allowedFrom, digitize, factProblem, type Allowed, type BusinessProfile } from "../voice/checks.ts";
import { wordsOf } from "../voice/text.ts";

const WEEKDAYS = "monday|tuesday|wednesday|thursday|friday|saturday|sunday";
const WHEN = `(?:today|tonight|tomorrow|this (?:morning|afternoon|evening|week(?:end)?)|next week|${WEEKDAYS}|end of (?:the )?day)`;

/** A sentence about finding something out, as opposed to one saying what will happen. */
const CHECKING = /\b(?:check(?:ing)?|double-?check(?:ing)?|look(?:ing)? into|see (?:if|whether|what)|find out|confirm whether|whether)\b/i;
const ASSERTS = /\b(?:will be|it'll|we'll (?:be|have|bring|deliver|make|get)|i'll (?:have|bring|deliver|get it)|is ready|be ready)\b/i;
/** A sentence about what the sender asked. */
const ABOUT_THEIRS = /\b(?:asking|asked|you mentioned|about|regarding|request\w*|enquir\w+|inquir\w+)\b/i;
const HOURS = /\b(?:open|opens|opening|close|closes|closed|hours)\b/i;
/** "…about your Saturday booking": the day names their thing, not our reply. */
const NAMES_THEIR_THING = /\b(?:about|regarding|for|your|the)\s+(?:(?:this|next|the|coming)\s+)?$/i;
const DAYS_AND_MONTHS = new RegExp(`\\b(${WEEKDAYS}|january|february|april|june|july|august|september|october|november|december)s?\\b`, "gi");
const CLOCK = /\b(?:noon|midday|midnight|\d{1,2}(?::\d\d)?\s*(?:a\.?m\.?|p\.?m\.?|o'?clock)(?![a-z])|\d{1,2}:\d\d)/gi;

const clock = (found: string) => found.toLowerCase().replace(/[\s.]/g, "").replace(/^midday$/, "noon").replace(/^(\d{1,2})(?=[apo]|$)/, "$1:00");
const clocksIn = (text: string) => (text.match(CLOCK) ?? []).map(clock);

/** Null when the sentence says nothing about opening hours; otherwise whether the profile agrees with it. */
function hoursAgree(sentence: string, profile: BusinessProfile): boolean | null {
  if (!HOURS.test(sentence)) return null;
  const shut = (text: string) => /\bclosed\b/i.test(text) && !/\b(?:not|never) closed\b/i.test(text);
  for (const clause of sentence.split(/[,;]|\bbut\b/i)) {
    const days = [...clause.matchAll(new RegExp(`\\b(${WEEKDAYS})s?\\b`, "gi"))].map((m) => m[1].toLowerCase());
    if (!days.length) continue;
    const closed = shut(clause) || (!/\bopen/i.test(clause) && shut(sentence) && !/\bopen/i.test(sentence));
    const open = !closed && (/\bopen/i.test(clause) || !shut(sentence));
    for (const day of days) {
      const line = profile.hours.find((l) => l.toLowerCase().startsWith(day));
      if (!line) return false;
      const isClosed = /closed/i.test(line);
      if ((closed && !isClosed) || (open && isClosed)) return false;
      if (days.length === 1 && open && clocksIn(clause).some((t) => !clocksIn(line).includes(t))) return false;
    }
  }
  return true;
}

interface PromiseRule {
  pattern: RegExp;
  why: string;
  /** Takes out wording that only looks like the promise. */
  prepare?: (sentence: string) => string;
  excused?: (sentence: string, found: RegExpExecArray, profile: BusinessProfile) => boolean;
}

const PROMISES: PromiseRule[] = [
  { pattern: /\b(refund\w*|money back|reimburs\w*|compensat\w*|credit (?:you|your account)|replacement|replace (?:it|them|your)|on the house)\b/i, why: "never offer a refund, credit or replacement the profile doesn’t state; say you will look into their request" },
  {
    pattern: /\b(?:yes,? we (?:can|will)|we can (?:certainly |definitely |absolutely )?(?:do|make|cater|fit|book|deliver|accommodate|have it)|we(?:'re| are) (?:available|free)|we have (?:availability|space|a slot|room)|that(?:'s| is) no problem|no problem at all)\b/i,
    why: "do not confirm that something can be done; say you will check",
    // "I'll check whether we can deliver" asks the question; it doesn't answer it.
    prepare: (s) => s.replace(/\b(whether|if)\s+we(?:'re| are| can| could| have)\b/gi, "$1 it is possible to"),
  },
  {
    pattern: /\b(?:you(?:'re| are) (?:all )?(?:set|booked|confirmed)|(?:is|are|been) (?:booked|confirmed|reserved)|i(?:'ve| have) (?:booked|reserved|scheduled|added)|see you (?:on|at|then|soon|tomorrow|today|next|this)|we(?:'ll| will) (?:see you|be there|deliver|have (?:it|them|everything) ready))\b/i,
    why: "do not confirm a booking, visit or delivery; say you will check",
    prepare: (s) => s.replace(/\b(?:nothing|before (?:anything|it)|until (?:anything|it)|not yet)\s+(?:is |are |gets? |has been )?(?:booked|confirmed|reserved)\b/gi, ""),
  },
  {
    pattern: new RegExp(`\\b(?:by|before|on|until)\\s+${WHEN}\\b`, "i"),
    why: "do not promise a day or time",
    excused: (s, _, profile) => s.endsWith("?") || (CHECKING.test(s) && !ASSERTS.test(s)) || hoursAgree(s, profile) === true,
  },
  {
    pattern: new RegExp(`\\b(get back|call|email|text|reply|respond|be in touch|follow up|confirm|send)\\b[^.!?\\n]{0,40}?\\b(${WHEN})\\b`, "i"),
    why: "do not promise when you will reply or send anything",
    excused: (s, found) => {
      const before = found[0].slice(0, found[0].length - found[2].length);
      if (found[1].toLowerCase() === "confirm") return /\bwhether\b/i.test(before);
      return s.endsWith("?") || NAMES_THEIR_THING.test(before);
    },
  },
  { pattern: /\b(?:within|in)\s+(?:the (?:next )?)?(?:\d+|an?|one|two|three|a few|a couple of)\s+(?:business )?(?:minutes?|hours?|days?|weeks?)\b/i, why: "do not promise how long anything will take" },
];

/** Everything a reply may state: the profile, the sender's first name and the owner's own sign-off. */
export function replyAllowed(profile: BusinessProfile, names: (string | null)[]): Allowed {
  const allowed = allowedFrom({ said: "", profile, tokens: [] });
  for (const word of wordsOf(names.filter(Boolean).join(" "))) allowed.words.add(word);
  // Days the profile shows as open may be named when quoting hours.
  for (const line of profile.hours) {
    const [day, rest] = [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1)];
    if (day && !/closed/i.test(rest)) allowed.calendar.add(day.trim().toLowerCase());
  }
  return allowed;
}

/** Promises in a text that the profile itself doesn't make. */
export function promisesIn(text: string, profile: BusinessProfile): string[] {
  const sentences = sentencesIn(text.replace(/’/g, "'"));
  const stated = (profile.about ?? "").replace(/’/g, "'");
  return PROMISES.filter(
    ({ pattern, prepare, excused }) =>
      !pattern.test(stated) &&
      sentences.some((raw) => {
        const sentence = prepare ? prepare(raw) : raw;
        const found = pattern.exec(sentence);
        return found !== null && !excused?.(sentence, found, profile);
      }),
  ).map((p) => p.why);
}

/** Opening hours stated wrongly: a real time pinned on the wrong day, or a closed day called open. */
function hoursProblem(text: string, profile: BusinessProfile): string | null {
  const wrong = sentencesIn(text.replace(/’/g, "'")).some((s) => !s.endsWith("?") && !CHECKING.test(s) && hoursAgree(s, profile) === false);
  return wrong ? "that doesn’t match the opening hours in the profile" : null;
}

/**
 * The reply without what it may repeat: a closed day it correctly calls closed,
 * and a day, time or head count the sender wrote, in a sentence about checking
 * or about what they asked. Never money, and never in a sentence that says what
 * will happen.
 */
function withoutEchoes(text: string, profile: BusinessProfile, theirs: string): string {
  const days = (s: string) => new Set([...s.matchAll(DAYS_AND_MONTHS)].map((m) => m[1].toLowerCase()));
  const digits = digitize(theirs.replace(/’/g, "'"));
  const theirDays = days(theirs);
  const theirClocks = new Set(clocksIn(digits));
  const theirCounts = new Set([...digits.matchAll(/(?<![$\d.,])\b\d+\b/g)].map((m) => m[0]));
  return sentencesIn(text.replace(/’/g, "'"))
    .map((s) => {
      if (hoursAgree(s, profile) === true && !CHECKING.test(s)) return s.replace(DAYS_AND_MONTHS, " ");
      if (!theirs || ASSERTS.test(s) || !(s.endsWith("?") || CHECKING.test(s) || ABOUT_THEIRS.test(s))) return s;
      return digitize(s)
        .replace(DAYS_AND_MONTHS, (found, day: string) => (theirDays.has(day.toLowerCase()) ? " " : found))
        .replace(CLOCK, (found) => (theirClocks.has(clock(found)) ? " " : found))
        .replace(/(?<![$\d.,:])\b\d+\b(?![.,:]?\d|\s*(?:dollars?|bucks?|%|percent))/g, (found) => (theirCounts.has(found) ? " " : found));
    })
    .join("\n");
}

/** Why a model's reply can't be shown, or null if it can. `theirs` is the message it answers. */
export function replyProblem(text: string, profile: BusinessProfile, names: (string | null)[], theirs = ""): string | null {
  return promisesIn(text, profile)[0] ?? hoursProblem(text, profile) ?? factProblem(withoutEchoes(text, profile, theirs), replyAllowed(profile, names));
}

/**
 * For words the owner typed themselves: what in them their profile doesn't back
 * up. Shown as a reminder only. Their words are theirs to send.
 */
export function editWarnings(text: string, profile: BusinessProfile): string[] {
  const allowed = replyAllowed(profile, []);
  const out: string[] = [];
  const money = /\$\s?\d|\b\d+ (?:dollars|bucks)\b/i.test(text);
  if (money && factProblem(text.match(/\$\s?\d+(?:[.,]\d+)*|\b\d+ (?:dollars|bucks)\b/gi)!.join(" "), allowed)) out.push("a price your profile doesn’t list");
  if (/\b(refund\w*|money back|free|discount\w*|compensat\w*|replacement)\b/i.test(text) && !/\b(refund|free|discount|replacement)/i.test(profile.about ?? "")) out.push("money back or something free");
  if (promisesIn(text, profile).some((p) => !p.startsWith("never offer"))) out.push("a booking, delivery or time promise");
  return out;
}

/* ── the owner's voice ── */

const GREETING = /^(hi|hey|hello|dear|good (?:morning|afternoon|evening))\b/i;
const CLOSING = /^(thanks|thank you|many thanks|best|best wishes|kind regards|warm regards|regards|cheers|warmly|sincerely|talk soon|all the best|take care)\b[,!.]?$/i;

/** The habits in a sample of the owner's writing, read by plain code. */
export function learnStyle(sample: string): Style {
  const text = sample.replace(/\r/g, "").trim();
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const hello = GREETING.exec(lines[0] ?? "")?.[1] ?? null;
  const greeting = hello ? hello.charAt(0).toUpperCase() + hello.slice(1).toLowerCase() : null;
  const last = lines.at(-1) ?? "";
  const before = lines.at(-2) ?? "";
  const short = (l: string) => l.length > 0 && l.length <= 40 && !/[?]/.test(l);
  let signoff: string | null = null;
  if (lines.length > 1) {
    if (CLOSING.test(before) && short(last)) signoff = `${before}\n${last}`;
    else if (CLOSING.test(last)) signoff = last;
    else if (/^[—–-]\s?\p{Lu}/u.test(last) && short(last)) signoff = last;
    else if (/^\p{Lu}[\p{L}'’-]+(?: (?:&|at|from|and)? ?\p{Lu}[\p{L}'’&-]*){0,3}$/u.test(last) && short(last)) signoff = last;
  }
  const sentences = text.split(/[.!?]+\s+/).filter((s) => s.trim().length > 3);
  const words = wordsOf(text).length;
  return { sample: text, greeting, signoff, exclaims: text.includes("!"), brief: sentences.length > 0 && words / sentences.length <= 14 };
}

export function traitsOf(style: Style): string[] {
  return [
    style.greeting ? `Opens with “${style.greeting} …”` : "No set greeting",
    style.signoff ? `Signs off “${style.signoff.replace(/\n/g, " ")}”` : "Signs off with the business name",
    style.exclaims ? "Happy to use exclamation marks" : "Keeps exclamation marks out",
    style.brief ? "Short sentences" : "Fuller sentences",
  ];
}
