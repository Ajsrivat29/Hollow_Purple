import { CATEGORY_IDS } from "@/config/categories";
import { DEFAULT_FILTERS, DEFAULT_VIEW } from "@/config/search";
import { TOWN_IDS } from "@/config/towns";
import { parseVisitTime } from "@/lib/visit-time";
import type {
  CategoryId,
  MinRating,
  PriceLevel,
  SearchFilters,
  SearchQuery,
  SortKey,
  TownId,
  ViewOptions,
} from "@/lib/types";

/**
 * Validation + (de)serialisation of filters. Shared by the API route (to
 * validate untrusted input) and the client (URL state).
 */

const MIN_RATINGS: MinRating[] = [0, 3.5, 4, 4.5];
const SORTS: SortKey[] = ["rating", "reviews", "name", "distance"];
export const MAX_KEYWORD_LENGTH = 100;

export const asCategory = (v: string | null): CategoryId =>
  v && (CATEGORY_IDS as string[]).includes(v) ? (v as CategoryId) : DEFAULT_FILTERS.category;

export const asTown = (v: string | null): TownId =>
  v && (TOWN_IDS as string[]).includes(v) ? (v as TownId) : DEFAULT_FILTERS.town;

export const asMinRating = (v: string | null): MinRating => {
  const n = Number(v);
  return (MIN_RATINGS as number[]).includes(n) ? (n as MinRating) : 0;
};

export const asPriceLevels = (v: string | null): PriceLevel[] => {
  if (!v) return [];
  const levels = v
    .split(",")
    .map(Number)
    .filter((n): n is PriceLevel => n === 1 || n === 2 || n === 3 || n === 4);
  return Array.from(new Set(levels)).sort();
};

export const asSort = (v: string | null): SortKey =>
  v && (SORTS as string[]).includes(v) ? (v as SortKey) : DEFAULT_VIEW.sort;

export const asKeyword = (v: string | null): string =>
  (v ?? "").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_KEYWORD_LENGTH);

/** API query string ⇄ SearchFilters. */
export function filtersToParams(f: SearchFilters): URLSearchParams {
  const p = new URLSearchParams();
  if (f.keyword) p.set("keyword", f.keyword);
  p.set("category", f.category);
  p.set("town", f.town);
  if (f.minRating) p.set("minRating", String(f.minRating));
  if (f.openNow) p.set("openNow", "1");
  if (f.priceLevels.length) p.set("price", f.priceLevels.join(","));
  return p;
}

export function filtersFromParams(p: URLSearchParams): SearchFilters {
  return {
    keyword: asKeyword(p.get("keyword")),
    category: asCategory(p.get("category")),
    town: asTown(p.get("town")),
    minRating: asMinRating(p.get("minRating")),
    openNow: p.get("openNow") === "1" || p.get("openNow") === "true",
    priceLevels: asPriceLevels(p.get("price")),
  };
}

/** The whole search, including how to show it. */
export function queryToParams(q: SearchQuery): URLSearchParams {
  const p = filtersToParams(q);
  if (q.showChains) p.set("chains", "1");
  if (q.hasOffers) p.set("offers", "1");
  if (q.sort !== DEFAULT_VIEW.sort) p.set("sort", q.sort);
  if (q.freeOnly) p.set("free", "1");
  if (q.visit) p.set("visit", q.visit);
  return p;
}

export function queryFromParams(p: URLSearchParams): SearchQuery {
  const visit = p.get("visit");
  return {
    ...filtersFromParams(p),
    showChains: p.get("chains") === "1",
    hasOffers: p.get("offers") === "1",
    sort: asSort(p.get("sort")),
    freeOnly: p.get("free") === "1",
    ...(visit && parseVisitTime(visit) ? { visit } : {}),
  };
}

/** Stable key for caching identical searches. */
export const filtersKey = (f: SearchFilters) => filtersToParams(f).toString();

/** Page URL state: the raw query text plus every chip value. */
export interface UrlState {
  q: string;
  filters: Omit<SearchFilters, "keyword">;
  view: ViewOptions;
}

export function urlStateToParams(s: UrlState): URLSearchParams {
  const p = new URLSearchParams();
  if (s.q) p.set("q", s.q);
  if (s.filters.category !== DEFAULT_FILTERS.category) p.set("cat", s.filters.category);
  if (s.filters.town !== DEFAULT_FILTERS.town) p.set("town", s.filters.town);
  if (s.filters.minRating) p.set("rating", String(s.filters.minRating));
  if (s.filters.openNow) p.set("open", "1");
  if (s.filters.priceLevels.length) p.set("price", s.filters.priceLevels.join(","));
  if (s.view.showChains) p.set("chains", "1");
  if (s.view.hasOffers) p.set("offers", "1");
  // "Closest" needs the visitor's location, which is never kept in the page address.
  if (s.view.sort !== DEFAULT_VIEW.sort && s.view.sort !== "distance") p.set("sort", s.view.sort);
  if (s.view.visit) p.set("visit", s.view.visit);
  return p;
}

export function urlStateFromParams(p: URLSearchParams): UrlState {
  const visit = p.get("visit");
  return {
    q: (p.get("q") ?? "").slice(0, 200),
    filters: {
      category: asCategory(p.get("cat")),
      town: asTown(p.get("town")),
      minRating: asMinRating(p.get("rating")),
      openNow: p.get("open") === "1",
      priceLevels: asPriceLevels(p.get("price")),
    },
    view: {
      showChains: p.get("chains") === "1",
      hasOffers: p.get("offers") === "1",
      // A shared link can't carry the sharer's location, so it can't open sorted by distance.
      sort: asSort(p.get("sort")) === "distance" ? DEFAULT_VIEW.sort : asSort(p.get("sort")),
      ...(visit && parseVisitTime(visit) ? { visit } : {}),
    },
  };
}
