import { describe, expect, it } from "vitest";

import { isChainName } from "@/config/chains";
import { isOfferActive, parseOffer } from "@/lib/offer-utils";
import { sortPlaces } from "@/lib/sort";
import type { PlaceSummary } from "@/lib/types";

const place = (name: string, rating: number | null, reviewCount: number): PlaceSummary => ({
  id: name,
  name,
  address: "",
  fullAddress: "",
  location: { lat: 0, lng: 0 },
  rating,
  reviewCount,
  priceLevel: null,
  categoryId: null,
  typeLabel: null,
  locality: null,
  open: { openNow: null, nextChange: null },
  phone: null,
  website: null,
  mapsUrl: null,
  photo: null,
  isChain: false,
  offer: null,
  temporarilyClosed: false,
});

describe("sortPlaces (rating)", () => {
  it("sorts by rating, then ranks low-review places below well-reviewed ones at the same rating", () => {
    const sorted = sortPlaces(
      [
        place("New 4.7", 4.7, 8),
        place("Busy 4.7", 4.7, 389),
        place("Quiet 4.7", 4.7, 12),
        place("Top 4.9", 4.9, 50),
        place("Unrated", null, 0),
        place("Okay 4.2", 4.2, 900),
      ],
      "rating",
    ).map((p) => p.name);
    expect(sorted).toEqual(["Top 4.9", "Busy 4.7", "Quiet 4.7", "New 4.7", "Okay 4.2", "Unrated"]);
  });

  it("supports most reviewed and name sorts", () => {
    const list = [place("b", 4, 10), place("A", 5, 3), place("c", 3, 99)];
    expect(sortPlaces(list, "reviews").map((p) => p.name)).toEqual(["c", "b", "A"]);
    expect(sortPlaces(list, "name").map((p) => p.name)).toEqual(["A", "b", "c"]);
  });
});

describe("isChainName", () => {
  it.each([
    ["CVS Pharmacy", true],
    ["Walgreens", true],
    ["The Home Depot", true],
    ["Dunkin'", true],
    ["McDonald's", true],
    ["ShopRite of Livingston", true],
    ["Starbucks Coffee", true],
    ["Sal's Subway Deli", false],
    ["Hearth & Crumb Bakery", false],
    ["Gapstow Bridge Cafe", false],
  ])("%s → %s", (name, expected) => {
    expect(isChainName(name)).toBe(expected);
  });
});

describe("offers", () => {
  it("validates entries and checks expiry", () => {
    const { offer } = parseOffer({ title: "Deal", description: "x", expiresAt: "2030-01-01T00:00:00Z" });
    expect(offer).not.toBeNull();
    expect(isOfferActive(offer!, Date.parse("2029-12-31T00:00:00Z"))).toBe(true);
    expect(isOfferActive(offer!, Date.parse("2030-01-02T00:00:00Z"))).toBe(false);
    expect(parseOffer({ title: "Deal", description: "x", expiresAt: "soon" }).offer).toBeNull();
    expect(parseOffer({ description: "x", expiresAt: "2030-01-01" }).offer).toBeNull();
  });
});
