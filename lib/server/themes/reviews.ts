/**
 * The reviews that get read, each with a fingerprint made from its date, rating
 * and words: reviews carry no id of their own, and an edited one gets a new
 * fingerprint, so it is read again. Also the quote check: a tag's quote must
 * really be in its review.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { createHash } from "node:crypto";

import type { MetricRow } from "../analytics/rows.ts";
import { localTime } from "../analytics/time.ts";
import { MAX_REVIEWS } from "../../themes/types.ts";

export interface Review {
  id: string;
  ts: number;
  date: string;
  rating: number;
  source: string;
  text: string;
}

const SOURCES: Record<MetricRow["origin"], string> = { demo: "Demo data", upload: "Your uploaded CSV", live: "Recorded on Essex Local" };

export const fingerprint = (row: Pick<MetricRow, "ts" | "value" | "text">) => createHash("sha256").update(`${row.ts}\n${row.value}\n${row.text ?? ""}`).digest("hex").slice(0, 20);

/** The newest written reviews, newest first, and how many had only a rating. */
export function writtenReviews(rows: MetricRow[]): { reviews: Review[]; ratingOnly: number } {
  const all = rows.filter((r) => r.source === "reviews" && r.metric === "review").sort((a, b) => b.ts - a.ts);
  const written = all.filter((r) => r.text?.trim());
  const seen = new Map<string, number>();
  const reviews = written.slice(0, MAX_REVIEWS).map((r) => {
    const base = fingerprint(r);
    const nth = (seen.get(base) ?? 0) + 1;
    seen.set(base, nth);
    return { id: nth === 1 ? base : `${base}-${nth}`, ts: r.ts, date: localTime(r.ts).day, rating: r.value, source: SOURCES[r.origin], text: r.text!.trim() };
  });
  return { reviews, ratingOnly: all.length - written.length };
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The part of `text` a quote points to, exactly as the review wrote it, or null
 * if the review doesn't say it. Only spacing, letter case and curly quote marks
 * may differ.
 */
export function findQuote(text: string, quote: string): string | null {
  const wanted = quote.trim().replace(/^["“”']+|["“”'.…!?,;]+$/g, "").trim();
  if (wanted.length < 3 || !/[\p{L}]/u.test(wanted)) return null;
  const pattern = wanted
    .split(/\s+/)
    .map((word) => escapeRegExp(word).replace(/['‘’]/g, "['‘’]").replace(/["“”]/g, '["“”]'))
    .join("\\s+");
  // Whole words only, so a quote can't be carved out of the middle of one.
  return new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, "iu").exec(text)?.[0] ?? null;
}
