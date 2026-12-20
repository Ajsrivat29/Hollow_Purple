import "server-only";

import { placeMatchesCategory, RULE_BY_ID } from "@/config/osm-categories";
import { PAGE_SIZE } from "@/config/search";
import { distanceMeters } from "@/lib/distance";
import { queryToParams } from "@/lib/filters";
import { openDuringVisit, openStateAt } from "@/lib/opening-hours";
import { PlacesApiError } from "@/lib/server/errors";
import { toDetails, toSummary, type OsmPlace } from "@/lib/server/places/osm-normalize";
import { comparator, type Rankable } from "@/lib/server/places/osm-rank";
import { getDataset } from "@/lib/server/places/osm";
import { matchesKeyword, normalizeText } from "@/lib/server/places/text";
import { applyWebsiteImages, loadWebsiteImages, queueWebsiteImages } from "@/lib/server/places/website-images";
import type { ApiErrorCode, Offer, PlaceDetails, PlaceSummary, SearchQuery, SearchResponse } from "@/lib/types";
import { applyView } from "@/lib/view";
import { parseVisitTime, type VisitTime } from "@/lib/visit-time";

/** Free listings from OpenStreetMap. Rating and price filters can't apply here. */

type OfferLookup = (place: OsmPlace) => Offer[];

export const OSM_CURSOR = "o.";

function passes(p: OsmPlace, q: SearchQuery, now: Date, visit: VisitTime | null): boolean {
  if (q.town !== "essex" && !p.towns.includes(q.town)) return false;
  if (!placeMatchesCategory(RULE_BY_ID[q.category], p.types, p.name)) return false;
  if (q.keyword && !matchesKeyword(p.searchText, q.keyword)) return false;
  if (visit) return openDuringVisit(p.schedule, visit);
  if (q.openNow && openStateAt(p.schedule, now).openNow !== true) return false;
  return true;
}

function rankable(p: OsmPlace, q: SearchQuery, offer: Offer | null): Rankable {
  const { keyword } = q;
  return {
    distanceM: q.sort === "distance" && q.near ? distanceMeters(p.location, q.near) : undefined,
    name: p.name,
    hasOffer: !!offer,
    nameMatches: !!keyword && matchesKeyword(normalizeText(p.name), keyword),
    hasHours: !!p.schedule,
    hasPhone: !!p.phone,
    hasWebsite: !!p.website,
    hasStreet: p.address.includes(","),
  };
}

// The cursor records how far into the ranked list the next page starts.
const encodeCursor = (key: string, offset: number) =>
  OSM_CURSOR + Buffer.from(JSON.stringify({ k: key, o: offset })).toString("base64url");

function decodeCursor(raw: string, key: string): number {
  try {
    if (raw.length > 2000) throw new Error("too long");
    const c = JSON.parse(Buffer.from(raw.slice(OSM_CURSOR.length), "base64url").toString("utf8"));
    if (c.k !== key || !Number.isInteger(c.o) || c.o < 0) throw new Error("mismatch");
    return c.o;
  } catch {
    throw new PlacesApiError("INVALID_REQUEST", "That page of results has expired. Please search again.", 400);
  }
}

export async function osmSearch(
  query: SearchQuery,
  cursor: string | null,
  offerFor: OfferLookup,
  fallback: ApiErrorCode | null,
): Promise<SearchResponse> {
  // The location is not part of this: the cursor goes in a web address. A moved visitor starts a new search.
  const key = queryToParams(query).toString();
  const offset = cursor ? decodeCursor(cursor, key) : 0;
  const now = new Date();
  const visit = parseVisitTime(query.visit);
  const { places, newPlaces } = await getDataset();
  await loadWebsiteImages();

  const { kept, hiddenChains, hiddenNoOffer } = applyView(
    places.filter((p) => passes(p, query, now, visit)),
    query,
    (p) => p.isChain,
    (p) => offerFor(p).length > 0,
  );
  const compare = comparator(query.sort);
  const ranked = kept
    .map((place) => ({ place, rank: rankable(place, query, offerFor(place)[0] ?? null) }))
    .sort((a, b) => compare(a.rank, b.rank));

  const end = offset + PAGE_SIZE;
  const page = ranked.slice(offset, end).map(({ place }) => place);
  const candidates = new Map([...(newPlaces ?? []), ...page, ...places].map((place) => [place.id, place]));
  queueWebsiteImages([...candidates.values()]);
  return {
    places: page.map((place) => applyWebsiteImages(toSummary(place, () => offerFor(place)[0] ?? null, now))),
    nextCursor: end < ranked.length ? encodeCursor(key, end) : null,
    source: "osm",
    total: ranked.length,
    hiddenChains,
    hiddenNoOffer,
    partial: false,
    fallback,
  };
}

/** Every independent listing that matches, not one page of them. */
export async function osmAll(query: SearchQuery): Promise<PlaceSummary[]> {
  const now = new Date();
  const { places } = await getDataset();
  return places.filter((p) => !p.isChain && passes(p, query, now, null)).map((p) => toSummary(p, () => null, now));
}

export async function osmDetails(id: string, offerFor: OfferLookup): Promise<PlaceDetails> {
  const place = (await getDataset()).byId.get(id);
  if (!place || place.isChain) throw new PlacesApiError("NOT_FOUND", "That place could not be found.", 404);
  await loadWebsiteImages();
  const offers = offerFor(place);
  const details = applyWebsiteImages(toDetails(place, () => offers[0] ?? null));
  return { ...details, offers, photos: details.photos.length || !details.photo ? details.photos : [details.photo] };
}
