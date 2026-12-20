import "server-only";

import { BROWSE_ALL_GROUPS, CATEGORY_BY_ID, placeMatchesCategory, type CategoryConfig } from "@/config/categories";
import { PLACES_CACHE_MAX_ENTRIES, PLACES_CACHE_TTL_MS } from "@/config/search";
import { ESSEX_COUNTY_NAME, TOWN_BY_ID, type TownConfig } from "@/config/towns";
import { filtersKey } from "@/lib/filters";
import { singleton, TtlCache } from "@/lib/server/cache";
import { PlacesApiError } from "@/lib/server/errors";
import {
  nearbySearch,
  placeDetails,
  textSearch,
  type NearbySearchBody,
  type TextSearchBody,
} from "@/lib/server/places/google";
import { normalizePlace, PRICE_LEVEL_ENUM, toDetails, toSummary, type InternalPlace } from "@/lib/server/places/normalize";
import type { LatLng, Offer, PlaceDetails, SearchFilters, SearchQuery, SearchResponse } from "@/lib/types";
import { applyView } from "@/lib/view";

type SubQuery = { kind: "text"; body: TextSearchBody } | { kind: "nearby"; body: NearbySearchBody };

interface SubResult {
  places: InternalPlace[];
  nextPageToken: string | null;
}

const searchCache = singleton(
  "searchCache",
  () => new TtlCache<Promise<SubResult>>(PLACES_CACHE_TTL_MS, PLACES_CACHE_MAX_ENTRIES),
);
const detailsCache = singleton(
  "detailsCache",
  () => new TtlCache<Promise<InternalPlace>>(PLACES_CACHE_TTL_MS, PLACES_CACHE_MAX_ENTRIES),
);

const latLng = (p: LatLng) => ({ latitude: p.lat, longitude: p.lng });

/**
 * Turn filters into one or more Google requests:
 * - typed keyword → one Text Search ("pizza in Millburn, NJ")
 * - category chip, nothing typed → one Text Search per category search term
 * - "All", nothing typed → Nearby Search (popularity) per browse group
 */
export function planSearch(f: SearchFilters): SubQuery[] {
  const town = TOWN_BY_ID[f.town];
  const category = CATEGORY_BY_ID[f.category];

  if (!f.keyword && category.id === "all") {
    return BROWSE_ALL_GROUPS.map((includedTypes) => ({
      kind: "nearby" as const,
      body: {
        includedTypes,
        locationRestriction: { circle: { center: latLng(town.center), radius: town.radius } },
        maxResultCount: 20,
        rankPreference: "POPULARITY" as const,
        languageCode: "en",
        regionCode: "us",
      },
    }));
  }

  const terms = f.keyword ? [{ textQuery: f.keyword }] : category.searches;
  return terms.map(({ textQuery, includedType }) => {
    const body: TextSearchBody = {
      textQuery: `${textQuery} in ${town.queryLocation}`,
      locationRestriction: { rectangle: { low: latLng(town.bounds.low), high: latLng(town.bounds.high) } },
      pageSize: 20,
      languageCode: "en",
      regionCode: "us",
    };
    if (includedType) body.includedType = includedType;
    if (f.minRating) body.minRating = f.minRating;
    if (f.openNow) body.openNow = true;
    if (f.priceLevels.length) body.priceLevels = f.priceLevels.map((l) => PRICE_LEVEL_ENUM[l]);
    return { kind: "text" as const, body };
  });
}

// ---- Cursor: next-page tokens per sub-query ---------------------------------

interface Cursor {
  /** Filters the cursor belongs to; a mismatch means it's stale. */
  k: string;
  t: Record<number, string>;
}

export const GOOGLE_CURSOR = "g.";

function encodeCursor(c: Cursor): string {
  return GOOGLE_CURSOR + Buffer.from(JSON.stringify(c)).toString("base64url");
}

function decodeCursor(raw: string, key: string): Cursor {
  try {
    if (raw.length > 8000) throw new Error("too long");
    const c = JSON.parse(Buffer.from(raw.slice(GOOGLE_CURSOR.length), "base64url").toString("utf8")) as Cursor;
    const tokensOk =
      c && typeof c.t === "object" && Object.values(c.t).every((t) => typeof t === "string" && t.length < 2000);
    if (!tokensOk || c.k !== key) throw new Error("mismatch");
    return c;
  } catch {
    throw new PlacesApiError("INVALID_REQUEST", "That page of results has expired. Please search again.", 400);
  }
}

// ---- Execution ---------------------------------------------------------------

function runSubQuery(q: SubQuery): Promise<SubResult> {
  const key = `${q.kind}:${JSON.stringify(q.body)}`;
  return searchCache.wrap(key, async () => {
    if (q.kind === "text") {
      const res = await textSearch(q.body);
      return {
        places: (res.places ?? []).map(normalizePlace).filter((p): p is InternalPlace => p !== null),
        nextPageToken: res.nextPageToken ?? null,
      };
    }
    const res = await nearbySearch(q.body);
    return {
      places: (res.places ?? []).map(normalizePlace).filter((p): p is InternalPlace => p !== null),
      nextPageToken: null,
    };
  });
}

const inBounds = (p: LatLng, town: TownConfig) =>
  p.lat >= town.bounds.low.lat &&
  p.lat <= town.bounds.high.lat &&
  p.lng >= town.bounds.low.lng &&
  p.lng <= town.bounds.high.lng;

/** Post-filter shared by live and demo data. */
export function placePasses(p: InternalPlace, f: SearchFilters, town: TownConfig, category: CategoryConfig): boolean {
  if (p.businessStatus === "CLOSED_PERMANENTLY") return false;

  if (town.id === "essex") {
    if (p.county ? p.county !== ESSEX_COUNTY_NAME : !inBounds(p.location, town)) return false;
  } else {
    const zipOk = p.postalCode !== null && town.zips.includes(p.postalCode);
    const localityOk = p.locality !== null && town.localities.includes(p.locality);
    if (!zipOk && !localityOk) return false;
  }

  if (!placeMatchesCategory(category, p.types, p.name)) return false;
  // Google applies these for Text Search already; Nearby Search can't, so check here.
  if (f.minRating && (p.rating ?? 0) < f.minRating) return false;
  if (f.openNow && p.open.openNow !== true) return false;
  if (f.priceLevels.length && (p.priceLevel === null || !f.priceLevels.includes(p.priceLevel))) return false;
  return true;
}

type OfferLookup = (placeId: string) => Offer | null;

export async function googleSearch(
  filters: SearchQuery,
  rawCursor: string | null,
  offerFor: OfferLookup,
): Promise<SearchResponse> {
  const town = TOWN_BY_ID[filters.town];
  const category = CATEGORY_BY_ID[filters.category];
  const key = filtersKey(filters);
  const plan = planSearch(filters);
  let queries: { index: number; query: SubQuery }[] = plan.map((query, index) => ({ index, query }));

  if (rawCursor) {
    const cursor = decodeCursor(rawCursor, key);
    queries = queries
      .filter(({ index, query }) => query.kind === "text" && cursor.t[index])
      .map(({ index, query }) => ({
        index,
        query: { kind: "text", body: { ...(query.body as TextSearchBody), pageToken: cursor.t[index] } },
      }));
  }

  const settled = await Promise.allSettled(queries.map(({ query }) => runSubQuery(query)));
  const failures = settled.filter((s): s is PromiseRejectedResult => s.status === "rejected");
  if (queries.length > 0 && failures.length === queries.length) throw failures[0].reason;
  for (const f of failures) console.warn("[places] sub-search failed:", (f.reason as Error)?.message);

  const seen = new Set<string>();
  const places: InternalPlace[] = [];
  const tokens: Record<number, string> = {};

  settled.forEach((s, i) => {
    if (s.status !== "fulfilled") return;
    if (s.value.nextPageToken) tokens[queries[i].index] = s.value.nextPageToken;
    for (const p of s.value.places) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      if (placePasses(p, filters, town, category)) places.push(p);
    }
  });

  const view = applyView(
    places.map((p) => toSummary(p, offerFor)),
    filters,
    (p) => p.isChain,
    (p) => !!p.offer,
  );
  return {
    places: view.kept,
    nextCursor: Object.keys(tokens).length ? encodeCursor({ k: key, t: tokens }) : null,
    source: "google",
    total: null,
    hiddenChains: view.hiddenChains,
    hiddenNoOffer: view.hiddenNoOffer,
    partial: failures.length > 0,
    fallback: null,
  };
}

export async function googleDetails(placeId: string, offerFor: OfferLookup): Promise<PlaceDetails> {
  const internal = await detailsCache.wrap(placeId, async () => {
    const raw = await placeDetails(placeId);
    const normalized = normalizePlace(raw);
    if (!normalized) throw new PlacesApiError("NOT_FOUND", "That place could not be found.", 404);
    return normalized;
  });
  return toDetails(internal, offerFor);
}
