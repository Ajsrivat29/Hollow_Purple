import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { arrivalCheck } from "../lib/arrival";
import { groupFeatures, osmFeatures } from "../lib/features";
import { queryFromParams, queryToParams, urlStateFromParams, urlStateToParams } from "../lib/filters";
import { estimateTrip, formatMiles, formatMinutes, parseNear, tripSummary } from "../lib/geo";
import { parseQuery } from "../lib/parser";
import { customerEvidence } from "../lib/server/customer-tools";
import { demoDetails, demoSearch } from "../lib/server/places/demo";
import { toDetails } from "../lib/server/places/normalize";
import { normalizeElements, toDetails as osmDetails, type OsmElement } from "../lib/server/places/osm-normalize";
import { comparator, type Rankable } from "../lib/server/places/osm-rank";
import { matchesKeyword } from "../lib/server/places/text";
import { sortPlaces } from "../lib/sort";
import type { OpenState, PlaceSummary, SearchFilters } from "../lib/types";

const HERE = { lat: 40.787, lng: -74.327 };

describe("Good to know", () => {
  it("states only what the map tags state", () => {
    expect(osmFeatures({})).toEqual([]);
    expect(osmFeatures({ wheelchair: "unknown", takeaway: "no", dog: "no" })).toEqual([]);
    expect(osmFeatures({ wheelchair: "yes", "diet:kosher": "only", internet_access: "wlan" }).map((f) => f.label)).toEqual(["Wheelchair accessible", "Wi-Fi", "Kosher"]);
  });

  it("keeps a stated lack of access, and leaves out paid Wi-Fi", () => {
    expect(osmFeatures({ wheelchair: "no", internet_access: "wlan", "internet_access:fee": "yes" })).toEqual([
      { id: "wheelchair", label: "Not wheelchair accessible", group: "accessibility", yes: false },
    ]);
    expect(groupFeatures(osmFeatures({ delivery: "yes" })).map((g) => g.title)).toEqual(["Ordering & service"]);
  });

  const square = [{ lat: 40, lon: -75 }, { lat: 40, lon: -74 }, { lat: 41, lon: -74 }, { lat: 41, lon: -75 }, { lat: 40, lon: -75 }];
  const places = (tags: Record<string, string>) =>
    normalizeElements([
      { type: "relation", id: 1, tags: { boundary: "administrative", admin_level: "6", name: "Essex County" }, members: [{ type: "way", geometry: square }] },
      { type: "node", id: 2, lat: HERE.lat, lon: HERE.lng, tags: { name: "Corner Drug", amenity: "pharmacy", ...tags } },
    ] as OsmElement[]);

  it("shows the facts in a listing's details and finds the listing by them", () => {
    const [place] = places({ wheelchair: "yes" });
    expect(osmDetails(place, () => null).features?.map((f) => f.id)).toEqual(["wheelchair"]);
    const search = parseQuery("wheelchair accessible pharmacy");
    expect(search.category).toBe("pharmacies");
    expect(matchesKeyword(place.searchText, search.keyword)).toBe(true);
  });

  it("never finds a place by access it says it lacks", () => {
    expect(matchesKeyword(places({ wheelchair: "no" })[0].searchText, "wheelchair")).toBe(false);
  });

  it("is something the shopper tools can cite", () => {
    const [place] = places({ wheelchair: "no" });
    expect(customerEvidence(osmDetails(place, () => null)).facts.find((f) => f.id === "details")?.value).toBe("Not wheelchair accessible");
    expect(customerEvidence(osmDetails(places({})[0], () => null)).facts.some((f) => f.id === "details")).toBe(false);
  });

  it("works for the demo listings too", () => {
    expect(toDetails(demoDetails("demo-mil-books")!, () => null).features?.[0].label).toBe("Not wheelchair accessible");
    const filters: SearchFilters = { keyword: "dog friendly", category: "all", town: "essex", minRating: 0, openNow: false, priceLevels: [] };
    expect(demoSearch(filters).map((p) => p.id)).toEqual(["demo-mil-cafe"]);
  });
});

describe("Near me", () => {
  it("accepts only a point near Essex County, rounded to about 100 m", () => {
    expect(parseNear("40.787123,-74.327456")).toEqual({ lat: 40.787, lng: -74.327 });
    for (const bad of [null, "", "40.787", "40.787,", "a,b", "34.05,-118.24", "40.787,-74.327,1", "Infinity,-74.3"]) {
      expect(parseNear(bad), String(bad)).toBeNull();
    }
  });

  it("never puts the location in an address", () => {
    const query = queryFromParams(new URLSearchParams("sort=distance&near=40.787,-74.327"));
    expect(query.near).toBeUndefined();
    expect(queryToParams({ ...query, near: HERE }).toString()).not.toContain("40.787");
    const url = urlStateToParams({ q: "", filters: { category: "all", town: "essex", minRating: 0, openNow: false, priceLevels: [] }, view: { showChains: false, hasOffers: false, sort: "distance" } });
    expect(url.has("sort")).toBe(false);
    expect(urlStateFromParams(new URLSearchParams("sort=distance")).view.sort).toBe("rating");
  });

  it("ranks the nearest listing first, and falls back to best match without a location", () => {
    const listing = (name: string, distanceM?: number): Rankable => ({ name, distanceM, hasOffer: false, nameMatches: false, hasHours: false, hasPhone: false, hasWebsite: false, hasStreet: false });
    const order = (list: Rankable[]) => [...list].sort(comparator("distance")).map((l) => l.name);
    expect(order([listing("Far", 900), listing("Unknown"), listing("Near", 100)])).toEqual(["Near", "Far", "Unknown"]);
    expect(order([listing("B"), listing("A")])).toEqual(["A", "B"]);
    const at = (name: string, lat: number) => ({ name, location: { lat, lng: HERE.lng }, rating: null, reviewCount: 0 }) as PlaceSummary;
    expect(sortPlaces([at("Far", 40.9), at("Near", 40.788)], "distance", HERE).map((p) => p.name)).toEqual(["Near", "Far"]);
  });

  it("estimates the trip and marks it as an estimate", () => {
    const trip = estimateTrip(HERE, { lat: 40.793, lng: -74.327 });
    expect(trip).toEqual({ meters: 867, driveMinutes: 2, walkMinutes: 11 });
    expect(tripSummary(trip)).toBe("0.5 mi away · ≈ 2 min drive · ≈ 11 min walk");
    expect(estimateTrip(HERE, { lat: 40.9, lng: -74.2 }).walkMinutes).toBeNull();
    expect([formatMiles(50), formatMinutes(60), formatMinutes(95)]).toEqual(["<0.1 mi", "1 hr", "1 hr 35 min"]);
  });
});

describe("Open when you arrive", () => {
  afterEach(() => vi.useRealTimers());
  // Wednesday 2 PM in New Jersey.
  const now = new Date("2026-12-02T19:00:00Z");
  const open = (openNow: boolean | null, minutes: number | null): OpenState => ({ openNow, nextChange: minutes === null ? null : new Date(now.getTime() + minutes * 60_000).toISOString() });
  const check = (state: OpenState, drive = 10) => arrivalCheck(state, drive, now);

  it("compares the drive with the next opening or closing", () => {
    expect(check(open(true, 240))).toEqual({ tone: "good", label: "Open when you arrive", detail: "Open until 6:00 PM" });
    expect(check(open(true, 30))).toMatchObject({ tone: "warn", label: "Closing soon after you arrive" });
    expect(check(open(true, 8))).toMatchObject({ tone: "bad", label: "Closes before you get there" });
    expect(check(open(false, 60))).toMatchObject({ tone: "bad", label: "Closed when you arrive", detail: "Opens at 3:00 PM" });
    expect(check(open(false, 5))).toMatchObject({ tone: "good", label: "Should be open by the time you arrive" });
  });

  it("names the day when the next opening isn't today", () => {
    expect(check(open(false, 19 * 60))?.detail).toBe("Opens at Thu 9:00 AM");
  });

  it("says nothing when the listing can't tell", () => {
    expect(check(open(null, 60))).toBeNull();
    expect(check(open(false, null))).toBeNull();
    expect(check(open(true, -5))).toBeNull();
    expect(check(open(true, null))).toEqual({ tone: "good", label: "Open when you arrive", detail: null });
  });
});
