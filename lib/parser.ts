import { CATEGORIES } from "@/config/categories";
import { TOWNS } from "@/config/towns";
import type { CategoryId, MinRating, PriceLevel, TownId } from "@/lib/types";

/**
 * Lightweight rule-based parser for queries like
 *   "pizza in Millburn open now", "4.5+ star pharmacy near Livingston", "cheap sushi".
 *
 * It records the character span of every phrase it understood, so the UI can
 * strip a phrase from the text when the user overrides that filter with a chip.
 */

export type ParsedField = "category" | "town" | "minRating" | "openNow" | "priceLevels";

export type Span = [start: number, end: number];

export interface ParsedQuery {
  /** Remaining free text to send to Text Search (may be empty). */
  keyword: string;
  category?: CategoryId;
  town?: TownId;
  minRating?: MinRating;
  openNow?: boolean;
  priceLevels?: PriceLevel[];
  spans: Partial<Record<ParsedField, Span[]>>;
}

interface Phrase {
  re: RegExp;
  apply: (m: RegExpExecArray, out: ParsedQuery) => void;
  field: ParsedField;
  /** Keep the matched words in the keyword (narrower than the category). */
  keep?: boolean;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");

/** Word-boundary aware, case-insensitive; tolerates a plural "s". */
const wordRe = (phrase: string) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(phrase)}s?(?![\\p{L}\\p{N}])`, "giu");

const RATING_STEPS: MinRating[] = [4.5, 4, 3.5];
function toMinRating(value: number): MinRating {
  return RATING_STEPS.find((step) => value >= step) ?? 0;
}

function buildPhrases(): Phrase[] {
  const phrases: { text: string; phrase: Phrase }[] = [];

  // Towns, optionally with a leading preposition and trailing ", NJ".
  for (const town of TOWNS) {
    for (const alias of town.aliases) {
      phrases.push({
        text: alias,
        phrase: {
          field: "town",
          re: new RegExp(
            `(?:(?<![\\p{L}])(?:in|near|around|by|close to|at|from)\\s+)?(?<![\\p{L}])${esc(alias)}(?:,?\\s*(?:nj|new jersey))?(?![\\p{L}])`,
            "giu",
          ),
          apply: (_m, out) => {
            out.town ??= town.id;
          },
        },
      });
    }
  }

  // Categories: whole-category terms are consumed; specifics stay in the keyword.
  for (const cat of CATEGORIES) {
    for (const term of cat.terms) {
      phrases.push({
        text: term,
        phrase: { field: "category", re: wordRe(term), apply: (_m, out) => void (out.category ??= cat.id) },
      });
    }
    for (const term of cat.specifics) {
      phrases.push({
        text: term,
        phrase: {
          field: "category",
          keep: true,
          re: wordRe(term),
          apply: (_m, out) => void (out.category ??= cat.id),
        },
      });
    }
  }

  // Longest phrases first so "coffee shop" wins over "shop", "west orange" over "orange".
  phrases.sort((a, b) => b.text.length - a.text.length);
  return phrases.map((p) => p.phrase);
}

const FIXED_PHRASES: Phrase[] = [
  // Ratings: "4.5+ star", "4 stars", "4.5 stars and up", "rated 4+", "4.5★"
  {
    field: "minRating",
    re: /(?:(?:rated|rating(?:\s+of)?|at\s+least|over|above)\s+)?(?<![\d.])([1-5](?:\.\d)?)\s*(?:\+|plus)?\s*(?:-\s*)?(?:stars?|★|star\s+rating|rating)?(?:\s*(?:\+|and\s+up|or\s+(?:more|higher|better)|rated))?(?![\d.])/giu,
    apply: () => {},
  },
  { field: "minRating", re: /\b(?:top|highest|best)[-\s]rated\b/giu, apply: (_m, o) => void (o.minRating ??= 4.5) },
  {
    field: "minRating",
    re: /\b(?:highly|well)[-\s](?:rated|reviewed)\b|\bgood\s+reviews\b/giu,
    apply: (_m, o) => void (o.minRating ??= 4),
  },

  // Open now
  {
    field: "openNow",
    re: /\b(?:open\s+(?:right\s+)?now|currently\s+open|still\s+open|open\s+late|open\s+today|opened\s+now|open)\b/giu,
    apply: (_m, o) => void (o.openNow = true),
  },

  // Price words & symbols
  {
    field: "priceLevels",
    re: /\b(?:dirt\s+cheap|very\s+cheap)\b/giu,
    apply: (_m, o) => void (o.priceLevels ??= [1]),
  },
  {
    field: "priceLevels",
    re: /\b(?:cheap(?:\s+eats)?|inexpensive|budget(?:[-\s]friendly)?|affordable|low[-\s]cost|bargain)\b/giu,
    apply: (_m, o) => void (o.priceLevels ??= [1, 2]),
  },
  {
    field: "priceLevels",
    re: /\b(?:mid[-\s]?range|moderately\s+priced|moderate)\b/giu,
    apply: (_m, o) => void (o.priceLevels ??= [2]),
  },
  {
    field: "priceLevels",
    re: /\b(?:upscale|fancy|expensive|high[-\s]end|luxury|splurge|pricey)\b/giu,
    apply: (_m, o) => void (o.priceLevels ??= [3, 4]),
  },
  {
    field: "priceLevels",
    re: /(?<![\w$])(\${1,4})(?![\w$])/gu,
    apply: (m, o) => void (o.priceLevels ??= [m[1].length as PriceLevel]),
  },
];

let cachedPhrases: Phrase[] | null = null;
function allPhrases(): Phrase[] {
  // Fixed phrases first: "open" / ratings / prices should never be eaten by a category word.
  cachedPhrases ??= [...FIXED_PHRASES, ...buildPhrases()];
  return cachedPhrases;
}

/** Filler words removed anywhere from the leftover keyword. */
const FILLER = new Set([
  "find", "show", "me", "best", "good", "great", "nice", "some", "any", "places", "place",
  "spot", "spots", "options", "local", "nearby", "near me", "around here", "please", "star",
  "stars", "rated", "rating", "independent", "small", "businesses", "business",
]);
/** Connector words removed only at the start / end of the leftover keyword. */
const EDGE = new Set([
  "in", "near", "around", "at", "on", "by", "with", "and", "or", "for", "the", "a", "an", "that",
  "is", "are", "which", "to", "of", "nj", "new", "jersey",
]);

function cleanKeyword(text: string): string {
  let words = text
    .replace(/[,;:!?]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .filter((w) => !FILLER.has(w.toLowerCase()));
  while (words.length && EDGE.has(words[0].toLowerCase())) words = words.slice(1);
  while (words.length && EDGE.has(words[words.length - 1].toLowerCase())) words = words.slice(0, -1);
  return words.join(" ").trim();
}

function overlaps(a: Span, taken: Span[]): boolean {
  return taken.some(([s, e]) => a[0] < e && s < a[1]);
}

export function parseQuery(input: string): ParsedQuery {
  const out: ParsedQuery = { keyword: "", spans: {} };
  const text = input.slice(0, 200);
  const consumed: Span[] = []; // removed from the keyword
  const taken: Span[] = []; // any matched span (consumed or kept)

  for (const phrase of allPhrases()) {
    phrase.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = phrase.re.exec(text))) {
      if (m[0].length === 0) {
        phrase.re.lastIndex++;
        continue;
      }
      const span: Span = [m.index, m.index + m[0].length];
      if (overlaps(span, taken)) continue;

      if (phrase.field === "minRating" && m[1] !== undefined) {
        // Numeric rating: only accept when there's a rating cue ("star", "+", "rated"...),
        // so "2 pizzas" or a street number isn't read as a rating.
        const hasCue = /\+|plus|star|★|rat|least|over|above|up|more|higher|better/i.test(m[0]);
        const value = Number(m[1]);
        if (!hasCue || value > 5) continue;
        out.minRating ??= toMinRating(value);
      } else {
        // Only the first match of a field sets it; later ones still get consumed.
        phrase.apply(m, out);
      }

      taken.push(span);
      if (!phrase.keep) consumed.push(span);
      (out.spans[phrase.field] ??= []).push(span);
    }
  }

  // Keyword = text minus consumed spans.
  consumed.sort((a, b) => a[0] - b[0]);
  let rest = "";
  let cursor = 0;
  for (const [s, e] of consumed) {
    rest += text.slice(cursor, s) + " ";
    cursor = e;
  }
  rest += text.slice(cursor);
  out.keyword = cleanKeyword(rest);
  return out;
}

/**
 * Remove the phrases that set `field` from the query text. Used when the user
 * overrides that filter with a chip, so the text and chips stay in agreement.
 */
export function removeFieldFromQuery(input: string, field: ParsedField): string {
  const parsed = parseQuery(input);
  const spans = [...(parsed.spans[field] ?? [])].sort((a, b) => b[0] - a[0]);
  let text = input;
  for (const [s, e] of spans) text = text.slice(0, s) + " " + text.slice(e);
  // Tidy dangling connectors left behind ("pizza in" → "pizza").
  return text
    .replace(/\s+/g, " ")
    .replace(/\s+([,.!?])/g, "$1")
    .replace(/(?:^|\s)(?:in|near|around|at|with|and|by)\s*$/i, "")
    .trim();
}
