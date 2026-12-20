/**
 * "Only use facts from the note and the business profile", enforced by plain
 * code on every sentence a model writes for Voice Inbox. A draft that states a
 * price, time, quantity, day, date, name, link, contact detail or offer that
 * neither the owner said nor the profile holds is rejected, asked again, then
 * given to another provider.
 *
 * Code can't judge meaning (a real price pinned on the wrong item, a promise
 * made in ordinary words). That is the reviewer's job, and then the owner's.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { phoneDigits } from "../../sites/format.ts";

export interface BusinessProfile {
  name: string;
  kind: string | null;
  town: string | null;
  address: string | null;
  phone: string | null;
  /** Lines like "Monday: 7:00 AM – 6:00 PM". */
  hours: string[];
  services: { name: string; price: string | null }[];
  about: string | null;
}

/** What drafts may state, gathered once per note. */
export interface Allowed {
  words: Set<string>;
  numbers: Set<number>;
  money: Set<number>;
  times: Set<string>;
  /** Days and months the owner said. The hours table doesn't count: it names every day. */
  calendar: Set<string>;
  /** Offer words ("free", "discount") the owner or the profile used. */
  offers: Set<string>;
  /** Emails and links in the profile, lower case. */
  addresses: string;
  phones: Set<string>;
  /** Placeholders standing for contact details in the note. */
  tokens: Set<string>;
}

/* ──────────────────────────────── numbers ────────────────────────────── */

const SMALL: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11,
  twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const SCALES: Record<string, number> = { hundred: 100, thousand: 1000, million: 1_000_000, dozen: 12 };
const NUMBER_RUN = new RegExp(
  `\\b(?:(?:a|half a|half)\\s+(?=(?:hundred|thousand|million|dozen)\\b))?(?:(?:${[...Object.keys(SMALL), ...Object.keys(TENS), ...Object.keys(SCALES), "\\d+"].join("|")})s?\\b[\\s-]*)+`,
  "gi",
);

/** "twenty one" → "21", "two dozen" → "24", "a hundred" → "100". "one" alone stays a word ("no one"). */
export function digitize(text: string): string {
  return text.replace(NUMBER_RUN, (run) => {
    const trailing = /[\s-]*$/.exec(run)![0];
    const parts = run.toLowerCase().trim().split(/[\s-]+/);
    // Digits followed by nothing countable are already digits.
    if (parts.every((p) => /^\d+s?$/.test(p))) return run;
    if (parts.length === 1 && /^ones?$/.test(parts[0])) return run;
    const half = parts[0] === "half";
    let total = 0;
    let current = 0;
    for (const part of parts) {
      if (part === "a" || part === "half") continue;
      const word = SCALES[part] === undefined && part.endsWith("s") && SCALES[part.slice(0, -1)] !== undefined ? part.slice(0, -1) : part;
      if (/^\d+$/.test(word)) current += Number(word);
      else if (word in SMALL) current += SMALL[word];
      else if (word in TENS) current += TENS[word];
      else if (word in SCALES) {
        const scale = SCALES[word];
        current = (current || 1) * scale;
        if (scale >= 1000) {
          total += current;
          current = 0;
        }
      } else return run;
    }
    const value = total + current;
    return `${half ? value / 2 : value}${trailing}`;
  });
}

const DIGITS = /\d+(?:,\d{3})*(?:\.\d+)?/g;
const valuesIn = (text: string) => [...text.matchAll(DIGITS)].map((m) => Number(m[0].replace(/,/g, "")));

const MONEY = /\$\s?(\d+(?:,\d{3})*(?:\.\d+)?)|(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:dollars?|bucks?|cents?)\b/gi;
const moneyIn = (digitized: string) => [...digitized.matchAll(MONEY)].map((m) => Number((m[1] ?? m[2]).replace(/,/g, "")));

const CLOCK = /\b(\d{1,2})(?::([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?|o['’]?clock)(?![a-z])|\b([01]?\d|2[0-3]):([0-5]\d)\b|\b(noon|midnight|midday)\b/gi;

function timesIn(digitized: string): string[] {
  return [...digitized.matchAll(CLOCK)].map((m) => {
    if (m[6]) return m[6].toLowerCase() === "midnight" ? "midnight" : "noon";
    if (m[4] !== undefined) return `${Number(m[4])}:${m[5]}`;
    const half = m[3][0].toLowerCase();
    return `${Number(m[1])}:${m[2] ?? "00"}${half === "o" ? "" : half}`;
  });
}

const CALENDAR = /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|april|june|july|august|september|october|november|december)s?\b/gi;
const calendarIn = (text: string) => [...text.matchAll(CALENDAR)].map((m) => m[1].toLowerCase());

const OFFER = /\b(free|discount(?:s|ed)?|refunds?|coupons?|vouchers?|complimentary|guarantee[ds]?|on the house|on us|half[- ](?:off|price)|percent off|% ?off|\d+ ?% ?off|special price|no charge)\b/gi;
/** "Feel free to…" offers nothing. */
const offersIn = (text: string) =>
  [...text.replace(/\bfeel free\b/gi, " ").matchAll(OFFER)].map((m) => m[1].toLowerCase().replace(/^discount.*$/, "discount").replace(/s$/, ""));

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const LINK = /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|co|info|biz|shop|xyz|ru|app|dev|me)\b/gi;
const PHONE = /(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\b\d{3})[\s.-]?\d{3}[\s.-]?\d{4}\b|\b\d{3}[.-]\d{4}\b/g;
const TOKEN = /\[(?:email|phone) \d+\]/g;

/* ──────────────────────────────── words ──────────────────────────────── */

const bare = (word: string) => word.toLowerCase().replace(/’/g, "'").replace(/'s$/, "").replace(/^'+|'+$/g, "");
const wordList = (text: string) => (text.replace(/’/g, "'").match(/[\p{L}\p{N}']+/gu) ?? []).map(bare);

export function allowedFrom(input: { said: string; profile: BusinessProfile; tokens: string[] }): Allowed {
  const { profile } = input;
  // The "1" in "[phone 1]" is not a number anyone said.
  const said = input.said.replace(TOKEN, " ");
  const priced = profile.services.map((s) => `${s.name} ${s.price ?? ""}`);
  // Everything except the hours table and phone number, which only vouch for times and for itself.
  const described = [profile.name, profile.kind, profile.town, profile.address, profile.about, ...priced].filter(Boolean).join("\n");
  const saidDigits = digitize(said);
  const profileDigits = digitize(described);
  const numbers = new Set([...valuesIn(said), ...valuesIn(saidDigits), ...valuesIn(profileDigits)]);
  // "two dozen" also vouches for "two" and "dozen" (12) said on their own.
  if (/\bdozens?\b/i.test(said)) numbers.add(12);
  for (const m of said.matchAll(new RegExp(`\\b(${[...Object.keys(SMALL), ...Object.keys(TENS)].join("|")})\\b`, "gi"))) {
    numbers.add(SMALL[m[1].toLowerCase()] ?? TENS[m[1].toLowerCase()]);
  }
  const money = new Set([...moneyIn(saidDigits), ...moneyIn(profileDigits)]);
  const times = new Set([...timesIn(saidDigits), ...timesIn(digitize([profile.about ?? "", ...profile.hours].join("\n")))]);
  // A time's digits are also fine written as plain numbers ("by 5").
  for (const value of valuesIn(profile.hours.join(" "))) numbers.add(value);
  const phones = new Set([...(profile.phone ? [profile.phone] : []), ...(profile.about?.match(PHONE) ?? [])].map(phoneDigits));
  return {
    words: new Set(wordList(`${said}\n${described}\n${profile.hours.join("\n")}`)),
    numbers,
    money,
    times,
    calendar: new Set(calendarIn(said)),
    offers: new Set(offersIn(`${said}\n${profile.about ?? ""}\n${priced.join("\n")}`)),
    addresses: (profile.about ?? "").toLowerCase(),
    phones,
    tokens: new Set(input.tokens),
  };
}

/** Capitalised words that are ordinary English here, not somebody's or something's name. */
const ORDINARY = new Set(
  (
    "i i'm i'll i've i'd ok okay hi hello hey dear thanks thank the a an we we're we'll we've our you your my me it it's is and or but so if to for of on in at with from by this that these those there here " +
    "yes no not please all team everyone folks best regards cheers warmly sincerely today tonight tomorrow morning afternoon evening week weekend soon again more us up out back " +
    "call email text message order check ask make confirm follow send reply restock buy get post update come see stop visit find let know hope look looking forward love glad happy sorry " +
    "new fresh sold some any every each one first next just also still now then than too very will can would could should may might " +
    "instagram facebook google website shop store"
  ).split(" "),
);

const CAPITALISED = /\p{Lu}[\p{L}'’]*/gu;
const HONORIFIC_BEFORE = /\b(?:Mr|Mrs|Ms|Mx|Dr)\.?\s+$/;
const SENTENCE_START = /(?:^|[.!?:;\n"“(•]|\s[—–-])\s*$/;
const GREETING = /\b(?:hi|hello|hey|dear)\b[ ,]+(?:(?:mr|mrs|ms|mx|dr)\.?\s+)?(\p{L}[\p{L}'’-]*)/giu;
const SIGN_OFF = /(?:\b(?:thanks|thank you|best|regards|cheers|sincerely|warmly|talk soon)\s*[,!.]?[ \t]*\n+|\n[ \t]*[—–-])[ \t]*(\p{L}[\p{L}'’-]*)/giu;

function known(word: string, allowed: Allowed): boolean {
  const w = bare(word);
  if (!w || ORDINARY.has(w) || allowed.words.has(w)) return true;
  return allowed.words.has(`${w}s`) || (w.endsWith("s") && allowed.words.has(w.slice(0, -1)));
}

/** A capitalised word nobody gave us, used as a name. */
function unknownName(text: string, allowed: Allowed): string | null {
  for (const pattern of [GREETING, SIGN_OFF]) {
    for (const m of text.matchAll(pattern)) {
      if (/^\p{Lu}/u.test(m[1]) && !known(m[1], allowed)) return m[1];
    }
  }
  for (const m of text.matchAll(CAPITALISED)) {
    const before = text.slice(0, m.index);
    // Any word starts a sentence with a capital, unless a title says a name follows.
    if (SENTENCE_START.test(before) && !HONORIFIC_BEFORE.test(before)) continue;
    if (/[\p{L}\p{N}]$/u.test(before)) continue;
    if (!known(m[0], allowed)) return m[0];
  }
  return null;
}

/** Why a sentence from a model can't be shown, or null if it can. `public` is for text meant to be posted. */
export function factProblem(text: string, allowed: Allowed, opts: { public?: boolean } = {}): string | null {
  for (const [token] of text.matchAll(TOKEN)) {
    if (opts.public) return "a public post must not include anyone's contact details";
    if (!allowed.tokens.has(token)) return `${token} is not a contact detail from the note`;
  }
  let rest = text.replace(TOKEN, " ");
  if (/\[[^\]]*\]|\{[^}]*\}|\bX{3,}\b|_{3,}/.test(rest)) return "do not leave blanks or placeholders to fill in; leave the detail out";
  if (/#[\p{L}\p{N}_]/u.test(rest)) return "no hashtags";
  for (const pattern of [EMAIL, LINK]) {
    for (const [found] of rest.matchAll(pattern)) {
      if (!allowed.addresses.includes(found.toLowerCase())) return "no links or email addresses: none is in the note or profile";
      rest = rest.replace(found, " ");
    }
  }
  for (const [found] of rest.matchAll(PHONE)) {
    if (!allowed.phones.has(phoneDigits(found))) return "that phone number is not in the business profile";
    rest = rest.replace(found, " ");
  }
  const digits = digitize(rest);
  for (const amount of moneyIn(digits)) if (!allowed.money.has(amount)) return "that price is not in the note or profile; leave prices out";
  const untimed = digits.replace(CLOCK, (found) => {
    return allowed.times.has(timesIn(found)[0]) ? " " : "\u0000";
  });
  if (untimed.includes("\u0000")) return "that time is not in the note or the opening hours; leave it out";
  for (const value of valuesIn(untimed)) if (!allowed.numbers.has(value)) return `the number ${value} is not in the note or profile; leave it out`;
  for (const day of calendarIn(rest)) if (!allowed.calendar.has(day)) return `the note never mentions ${day}; leave days and dates out`;
  for (const offer of offersIn(rest)) if (!allowed.offers.has(offer)) return "do not offer anything free, a discount, a refund or a guarantee that the note didn't";
  const name = unknownName(rest, allowed);
  if (name) return `"${name}" looks like a name that is not in the note or profile; use sentence case and only names you were given`;
  return null;
}

/** Names of people in the note who were addressed with a title, or are being replied to. */
export function customerNames(said: string, repliedTo: string[], profile: BusinessProfile): string[] {
  const own = new Set(wordList(`${profile.name} ${profile.town ?? ""} ${profile.address ?? ""}`));
  const names = new Set<string>();
  for (const m of said.matchAll(/\b(?:Mr|Mrs|Ms|Mx|Dr)\.?\s+(\p{Lu}[\p{L}'’-]+)/gu)) names.add(bare(m[1]));
  for (const to of repliedTo) {
    for (const [word] of to.matchAll(CAPITALISED)) if (!ORDINARY.has(bare(word))) names.add(bare(word));
  }
  return [...names].filter((n) => !own.has(n));
}

export const mentionsAny = (text: string, names: string[]) => {
  const words = new Set(wordList(text));
  return names.some((n) => words.has(n));
};

const SEASON = /\b(spring|summer|autumn|winter|this fall|holidays?|christmas|thanksgiving|easter|halloween|valentine'?s)\b/gi;
const HOW_OFTEN = /\b(daily|every ?day|every morning|all day|year[- ]round|always)\b/gi;
const WILL_HAVE = /\b(?:we(?:'ll| will| are going to)(?: be)? (?:\w+ )?(?:bak\w+|mak\w+|serv\w+|restock\w+|hav\w+|offer\w+|open\w*|bring\w*)|back in stock|(?:more|fresh)\b[^.!?\n]{0,30}\btomorrow)\b/i;
const BACK_ROOM = /\b(running low|run(?:ning)? out|low on|almost out|nearly out|supplier|restock\w*|reorder\w*|bills?|plumber|repair\w*|broken|never (?:showed|arrived|came)|didn't (?:show|arrive|come))\b/i;
const STREET = /\b\d+\s+\p{Lu}[\p{L}'’]*(?:\s\p{Lu}[\p{L}'’]*)?\s(?:Street|St|Road|Rd|Avenue|Ave|Lane|Ln|Drive|Dr|Way|Place|Pl|Boulevard|Blvd|Court|Ct)\b/u;

/** What a public post says beyond the note: back-room matters, or claims and details nobody asked for. */
export function postProblem(text: string, said: string, profile: BusinessProfile): string | null {
  const post = text.replace(/’/g, "'");
  const note = said.replace(/’/g, "'");
  const given = `${note}\n${profile.about ?? ""}`.toLowerCase();
  for (const pattern of [SEASON, HOW_OFTEN]) {
    for (const [found] of post.matchAll(pattern)) if (!given.includes(found.toLowerCase())) return `the note never mentions “${found}”; claim only what it says`;
  }
  if (BACK_ROOM.test(post)) return "keep stock levels, deliveries, repairs and bills out of a public post";
  if (WILL_HAVE.test(post) && !WILL_HAVE.test(note)) return "don’t promise what will be made or available; the note doesn’t say it";
  const contact = post.search(PHONE) >= 0 || STREET.test(post);
  return contact && !/\b(phone|call us|address)\b/i.test(note) ? "leave the phone number and address out of the post; the note didn’t ask for them" : null;
}
