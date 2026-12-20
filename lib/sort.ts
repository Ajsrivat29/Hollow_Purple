import { LOW_CONFIDENCE_REVIEW_THRESHOLD } from "@/config/search";
import { distanceMeters } from "@/lib/distance";
import type { LatLng, PlaceSummary, SortKey } from "@/lib/types";

export const isLowConfidence = (p: Pick<PlaceSummary, "reviewCount">) =>
  p.reviewCount < LOW_CONFIDENCE_REVIEW_THRESHOLD;

const byName = (a: PlaceSummary, b: PlaceSummary) =>
  a.name.localeCompare(b.name, "en", { sensitivity: "base" });

/**
 * Highest rating first. At the same rating, well-reviewed places beat
 * low-confidence ones (< threshold reviews), then more reviews win.
 * Unrated places always go last.
 */
export function compareByRating(a: PlaceSummary, b: PlaceSummary): number {
  const ra = a.rating ?? -1;
  const rb = b.rating ?? -1;
  if (rb !== ra) return rb - ra;
  const la = isLowConfidence(a);
  const lb = isLowConfidence(b);
  if (la !== lb) return la ? 1 : -1;
  if (b.reviewCount !== a.reviewCount) return b.reviewCount - a.reviewCount;
  return byName(a, b);
}

export function compareByReviews(a: PlaceSummary, b: PlaceSummary): number {
  if (b.reviewCount !== a.reviewCount) return b.reviewCount - a.reviewCount;
  const d = (b.rating ?? -1) - (a.rating ?? -1);
  return d !== 0 ? d : byName(a, b);
}

/** Nearest first; ties fall back to rating order. */
const byDistanceFrom = (from: LatLng) => (a: PlaceSummary, b: PlaceSummary) =>
  distanceMeters(a.location, from) - distanceMeters(b.location, from) || compareByRating(a, b);

export function sortPlaces(places: PlaceSummary[], sort: SortKey, near?: LatLng): PlaceSummary[] {
  if (sort === "distance" && near) return [...places].sort(byDistanceFrom(near));
  const cmp = sort === "reviews" ? compareByReviews : sort === "name" ? byName : compareByRating;
  return [...places].sort(cmp);
}
