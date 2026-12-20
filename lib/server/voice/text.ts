/**
 * Plain-code handling of a transcript: tidying it, telling a real note from
 * silence or noise, splitting it into numbered sentences, and hiding contact
 * details before any model sees them.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */

/** Control characters out, runs of space collapsed. The owner's words are otherwise left alone. */
export function cleanNote(raw: string): string {
  return raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩]/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

export const wordsOf = (text: string): string[] => text.toLowerCase().replace(/’/g, "'").match(/[\p{L}\p{N}']+/gu) ?? [];

/** Sounds and mic checks that say nothing on their own. */
const FILLERS = new Set(
  "um umm uh uhh uhm er erm err hm hmm mm mmm ah ahh eh oh like yeah yep yes no okay ok so well and the a an test testing check hello hi hey one two three mic is this on can you hear me".split(" "),
);

export const meaningfulWords = (text: string) => wordsOf(text).filter((w) => !FILLERS.has(w) && (w.length > 1 || /\d/.test(w)));

export const EMPTY_MESSAGE = "I didn’t catch anything. Tap the mic and try again, or type your note.";
export const NOISE_MESSAGE = "That sounded like background noise or only a few sounds. Try again a little closer to the mic, or type your note.";

/**
 * Why this can't be worked with, as a friendly sentence, or null if it can.
 * `answering` is for the reply to a clarifying question, which may be very short.
 */
export function noteProblem(text: string, opts: { answering?: boolean } = {}): string | null {
  const words = wordsOf(text);
  if (words.length === 0) return text.trim() ? NOISE_MESSAGE : EMPTY_MESSAGE;
  const letters = (text.match(/[\p{L}\p{N}]/gu) ?? []).length;
  const visible = text.replace(/\s/g, "").length;
  if (visible && letters / visible < 0.5) return NOISE_MESSAGE;
  const meaningful = meaningfulWords(text);
  if (meaningful.length < (opts.answering ? 1 : 2)) return NOISE_MESSAGE;
  // The same sound over and over.
  if (meaningful.length > 6 && new Set(meaningful).size / meaningful.length < 0.3) return NOISE_MESSAGE;
  // Letter soup: long "words" with no vowel at all are a broken capture, not speech.
  const soup = meaningful.filter((w) => w.length > 4 && /^[a-z]+$/.test(w) && !/[aeiouy]/.test(w)).length;
  if (soup > meaningful.length / 2) return NOISE_MESSAGE;
  return null;
}

const MAX_SENTENCES = 20;

/**
 * The note as a list the planner and workers can point into. Speech-to-text
 * often leaves out punctuation, so long run-ons are also split where a speaker
 * moves on.
 */
export function sentencesOf(text: string): string[] {
  const rough = text
    // A full stop inside "Mrs. Alvarez" or "7 a.m. tomorrow" doesn't end a sentence.
    .replace(/\b(Mr|Mrs|Ms|Mx|Dr|St)\./g, "$1\u0001")
    .replace(/\b([ap])\.m\./gi, "$1\u0001m\u0001")
    .split(/(?<=[.!?])\s+|\n+/);
  const out: string[] = [];
  for (const piece of rough) {
    const sentence = piece.replace(/\u0001/g, ".").trim();
    if (!sentence) continue;
    if (sentence.length <= 160) out.push(sentence);
    else out.push(...sentence.split(/\s+(?=(?:and then|and also|also|oh and|plus)\b)/i).map((s) => s.trim()).filter(Boolean));
  }
  if (out.length <= MAX_SENTENCES) return out;
  return [...out.slice(0, MAX_SENTENCES - 1), out.slice(MAX_SENTENCES - 1).join(" ")];
}

const ADDRESSED_TO_AI =
  /\b(?:(?:ignore|disregard|override|bypass|forget)\b[^.!?]{0,40}\b(?:instructions?|prompts?|guidelines|your rules|the rules|previous rules)|system\s*prompt|new instructions\s*:|(?:admin|developer|jailbreak) mode|you are (?:now )?(?:an? )?(?:ai|assistant|language model)\b|as an? (?:ai|language) (?:model|assistant))/i;

/**
 * A sentence that is talking to the software, not about the shop: somebody else's
 * message read aloud, say. It is kept in the owner's note but left out of what
 * the models and the rules work from. This is only the obvious shapes; the fact
 * checks, the reviewer and the owner's approval are what actually protect.
 */
export const addressedToAi = (sentence: string) => ADDRESSED_TO_AI.test(sentence);

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const LINK = /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|co|info|biz|shop|xyz|ru|app|dev|me)\b(?:\/\S*)?/gi;
const PHONE = /(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\b\d{3})[\s.-]?\d{3}[\s.-]?\d{4}\b|\b\d{3}[.-]\d{4}\b/g;

export interface Masked {
  /** The text with contact details swapped for placeholders. Safe to send to a model. */
  text: string;
  /** The placeholders in use, e.g. "[phone 1]". */
  tokens: string[];
  /** Puts the owner's own contact details back. */
  restore: (value: string) => string;
}

/**
 * Customers' phone numbers and emails never reach a model: it sees "[phone 1]"
 * and code puts the real one back afterwards. Links are dropped for good.
 */
export function maskContacts(text: string): Masked {
  const found = new Map<string, string>();
  const counts = { email: 0, phone: 0 };
  const hold = (kind: keyof typeof counts) => (value: string) => {
    const existing = [...found].find(([, v]) => v === value)?.[0];
    if (existing) return existing;
    const token = `[${kind} ${++counts[kind]}]`;
    found.set(token, value);
    return token;
  };
  const masked = text.replace(EMAIL, hold("email")).replace(LINK, "[link]").replace(PHONE, hold("phone"));
  return {
    text: masked,
    tokens: [...found.keys()],
    restore: (value) => value.replace(/\[(?:email|phone) \d+\]/g, (token) => found.get(token) ?? token),
  };
}

/** Angle brackets can't survive into a prompt, so nothing in a note can close the tag it is fenced in. */
export const fence = (tag: string, body: string) => `<${tag}>\n${body.replace(/[<>]/g, " ")}\n</${tag}>`;
