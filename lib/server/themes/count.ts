/**
 * All the arithmetic: which themes have enough reviews, in what order, and which
 * complaint comes first. Models have no part in any of it.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { MIN_REVIEWS, THEMES, type Sentiment, type ThemeView } from "../../themes/types.ts";
import type { Review } from "./reviews.ts";

export interface Tag {
  theme: string;
  sentiment: Sentiment;
  quote: string;
  disputed?: boolean | undefined;
}

export interface Tagged {
  review: Review;
  tags: Tag[];
}

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

/**
 * Themes both praised and complained about say which side each count is, so
 * neither reads as every mention of it.
 */
export function bothSides(praise: ThemeView[], complaints: ThemeView[]) {
  const side = (list: ThemeView[], other: ThemeView[], words: string) => list.map((t) => (other.some((o) => o.theme === t.theme) ? { ...t, statement: `${t.statement} ${words}` } : t));
  return { praise: side(praise, complaints, "as praise"), complaints: side(complaints, praise, "as a complaint") };
}

/**
 * Themes of one sentiment with at least MIN_REVIEWS reviews, most reviews first.
 * Ties go to the more recent, then for complaints the lower rated (for praise the
 * higher rated). "Other" is never ranked: it isn't one thing.
 */
export function rank(tagged: Tagged[], sentiment: "praise" | "complaint"): ThemeView[] {
  const total = tagged.length;
  const byTheme = new Map<string, { review: Review; tag: Tag }[]>();
  for (const { review, tags } of tagged) {
    const mine = new Set<string>();
    for (const tag of tags) {
      if (tag.sentiment !== sentiment || tag.theme === "other" || !THEMES[tag.theme] || mine.has(tag.theme)) continue;
      mine.add(tag.theme);
      byTheme.set(tag.theme, [...(byTheme.get(tag.theme) ?? []), { review, tag }]);
    }
  }
  return [...byTheme]
    .filter(([, found]) => found.length >= MIN_REVIEWS)
    .map(([theme, found]) => {
      const sorted = [...found].sort((a, b) => b.review.ts - a.review.ts);
      return { theme, sorted, latest: sorted[0].review.ts, rating: mean(sorted.map((f) => f.review.rating)) };
    })
    .sort(
      (a, b) =>
        b.sorted.length - a.sorted.length ||
        b.latest - a.latest ||
        (sentiment === "complaint" ? a.rating - b.rating : b.rating - a.rating) ||
        a.theme.localeCompare(b.theme),
    )
    .map(({ theme, sorted }) => {
      const label = THEMES[theme].label;
      return {
        theme,
        label,
        count: sorted.length,
        total,
        percent: Math.round((sorted.length / total) * 100),
        statement: `${sorted.length} of ${total} reviews mention ${label.toLowerCase()}`,
        reviews: sorted.map(({ review, tag }) => ({ id: review.id, date: review.date, rating: review.rating, source: review.source, text: review.text, quote: tag.quote, disputed: Boolean(tag.disputed) })),
      };
    });
}
