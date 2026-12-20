import type { SortKey } from "@/lib/types";

/** What ranking looks at. The free map data has no ratings, so we don't pretend it does. */
export interface Rankable {
  name: string;
  hasOffer: boolean;
  /** The search words appear in the business's own name. */
  nameMatches: boolean;
  hasHours: boolean;
  hasPhone: boolean;
  hasWebsite: boolean;
  hasStreet: boolean;
  /** Straight-line meters from the visitor; only set when sorting by distance. */
  distanceM?: number;
}

const byName = (a: Rankable, b: Rankable) => a.name.localeCompare(b.name, "en", { sensitivity: "base" });

/** How much a listing tells a visitor. Hours count most: they enable "open now". */
export const completeness = (p: Rankable) =>
  (p.hasHours ? 3 : 0) + (p.hasPhone ? 2 : 0) + (p.hasWebsite ? 2 : 0) + (p.hasStreet ? 1 : 0);

/** Offers first, then name matches, then the most complete listings, then A–Z. */
export function compareByBestMatch(a: Rankable, b: Rankable): number {
  return (
    Number(b.hasOffer) - Number(a.hasOffer) ||
    Number(b.nameMatches) - Number(a.nameMatches) ||
    completeness(b) - completeness(a) ||
    byName(a, b)
  );
}

/** Nearest first. Ties, and searches with no location, fall back to best match. */
export function compareByDistance(a: Rankable, b: Rankable): number {
  // Infinity - Infinity is NaN, which is falsy, so two unlocated listings fall through to best match.
  return (a.distanceM ?? Infinity) - (b.distanceM ?? Infinity) || compareByBestMatch(a, b);
}

/** Without ratings, every order except "name" and "distance" means best match. */
export const comparator = (sort: SortKey) =>
  sort === "name" ? byName : sort === "distance" ? compareByDistance : compareByBestMatch;
