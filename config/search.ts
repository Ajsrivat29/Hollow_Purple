import type { MinRating, PriceLevel, SearchFilters, SortKey, ViewOptions } from "@/lib/types";

/** Businesses with fewer reviews than this rank below well-reviewed ones at the same rating. */
export const LOW_CONFIDENCE_REVIEW_THRESHOLD = 10;

/** Server-side in-memory cache for Places responses (Google allows short-lived caching). */
export const PLACES_CACHE_TTL_MS = 5 * 60 * 1000;
export const PLACES_CACHE_MAX_ENTRIES = 300;

/** Free OpenStreetMap data: refreshed in the background once it's this old. */
export const DATA_TTL_MS = 24 * 60 * 60 * 1000;
/** After every data server fails, wait this long before trying again. */
export const DATA_RETRY_COOLDOWN_MS = 30_000;
/** Results per page for the free listings. */
export const PAGE_SIZE = 40;
/** After Google reports its daily limit, use free listings for this long before retrying. */
export const GOOGLE_QUOTA_COOLDOWN_MS = 5 * 60 * 1000;

/** Delay between the last keystroke and the search request. */
export const SEARCH_DEBOUNCE_MS = 350;

/** Per-IP request budget for our API routes, to protect the Google quota. */
export const RATE_LIMIT = { windowMs: 60_000, maxRequests: 90 };

export const RATING_OPTIONS: { value: MinRating; label: string }[] = [
  { value: 0, label: "Any" },
  { value: 3.5, label: "3.5+" },
  { value: 4, label: "4.0+" },
  { value: 4.5, label: "4.5+" },
];

export const PRICE_OPTIONS: { value: PriceLevel; label: string; name: string }[] = [
  { value: 1, label: "$", name: "Inexpensive" },
  { value: 2, label: "$$", name: "Moderate" },
  { value: 3, label: "$$$", name: "Expensive" },
  { value: 4, label: "$$$$", name: "Very expensive" },
];

export const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "rating", label: "Highest rated" },
  { value: "reviews", label: "Most reviewed" },
  { value: "name", label: "Name (A–Z)" },
];

/** Offered only while "Near me" is on, because it needs the visitor's location. */
export const DISTANCE_SORT_OPTION: { value: SortKey; label: string } = { value: "distance", label: "Closest to me" };

/** The free listings have no ratings, so "rating" order means best match there. */
export const FREE_SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "rating", label: "Best match" },
  { value: "name", label: "Name (A–Z)" },
];

export const DEFAULT_FILTERS: SearchFilters = {
  keyword: "",
  category: "all",
  town: "essex",
  minRating: 0,
  openNow: false,
  priceLevels: [],
};

export const DEFAULT_VIEW: ViewOptions = {
  showChains: false,
  hasOffers: false,
  sort: "rating",
};
