import "server-only";

import { CATEGORY_BY_ID } from "@/config/categories";
import { TOWN_BY_ID } from "@/config/towns";
import { DIRECTORY_PLACE_ID } from "@/lib/directory-place-id";
import { PlacesApiError } from "@/lib/server/errors";
import { getActiveOffers, getDemoOffers } from "@/lib/server/offers";
import { demoDetails, demoSearch } from "@/lib/server/places/demo";
import { isDemoMode } from "@/lib/server/places/google";
import { placePasses } from "@/lib/server/places/google-search";
import { toDetails, toSummary } from "@/lib/server/places/normalize";
import { OSM_CURSOR, osmAll, osmDetails, osmSearch } from "@/lib/server/places/osm-search";
import type { PlaceResponse, PlaceSummary, SearchFilters, SearchQuery, SearchResponse } from "@/lib/types";
import { applyView } from "@/lib/view";
import { parseVisitTime } from "@/lib/visit-time";

export async function searchPlaces(query: SearchQuery, cursor: string | null): Promise<SearchResponse> {
  if (isDemoMode()) {
    const offerFor = await getDemoOffers();
    const town = TOWN_BY_ID[query.town];
    const category = CATEGORY_BY_ID[query.category];
    const visit = parseVisitTime(query.visit);
    const filters = visit ? { ...query, openNow: false } : query;
    const view = applyView(
      demoSearch(filters, visit).filter((place) => placePasses(place, filters, town, category))
        .map((place) => toSummary(place, (id) => offerFor(id)[0] ?? null)),
      { ...query, showChains: false },
      (place) => place.isChain,
      (place) => !!place.offer,
    );
    return {
      places: view.kept, nextCursor: null, source: "demo", total: view.kept.length,
      hiddenChains: view.hiddenChains, hiddenNoOffer: view.hiddenNoOffer, partial: false, fallback: null,
    };
  }
  if (cursor && !cursor.startsWith(OSM_CURSOR)) {
    throw new PlacesApiError("INVALID_REQUEST", "That page of results has expired. Please search again.", 400);
  }
  return osmSearch({ ...query, showChains: false }, cursor, await getActiveOffers(), null);
}

/** Every independent listing matching a word and a town, for lists that aren't a search page. */
export async function allListings(filters: Pick<SearchFilters, "keyword" | "town">): Promise<PlaceSummary[]> {
  const query: SearchQuery = { ...filters, category: "all", minRating: 0, openNow: false, priceLevels: [], showChains: false, hasOffers: false, sort: "name", freeOnly: true };
  if (!isDemoMode()) return osmAll(query);
  const town = TOWN_BY_ID[query.town];
  const category = CATEGORY_BY_ID[query.category];
  return demoSearch(query)
    .filter((place) => placePasses(place, query, town, category))
    .map((place) => toSummary(place, () => null))
    .filter((place) => !place.isChain);
}

export async function getPlace(placeId: string): Promise<PlaceResponse> {
  if (isDemoMode()) {
    const place = demoDetails(placeId);
    if (!place) throw new PlacesApiError("NOT_FOUND", "That place could not be found.", 404);
    const offerFor = await getDemoOffers();
    return { place: { ...toDetails(place, (id) => offerFor(id)[0] ?? null), offers: offerFor(placeId) }, source: "demo" };
  }
  if (!DIRECTORY_PLACE_ID.test(placeId)) {
    throw new PlacesApiError("NOT_FOUND", "That place could not be found.", 404);
  }
  const offerFor = await getActiveOffers();
  return { place: await osmDetails(placeId, offerFor), source: "osm" };
}
