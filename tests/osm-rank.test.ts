import { describe, expect, it } from "vitest";

import { queryFromParams, queryToParams } from "@/lib/filters";
import { comparator, type Rankable } from "@/lib/server/places/osm-rank";
import { applyView } from "@/lib/view";

const place = (name: string, extra: Partial<Rankable> = {}): Rankable => ({
  name,
  hasOffer: false,
  nameMatches: false,
  hasHours: false,
  hasPhone: false,
  hasWebsite: false,
  hasStreet: false,
  ...extra,
});

describe("free listing ranking", () => {
  it("puts offers, then name matches, then complete listings first", () => {
    const list = [
      place("Bare"),
      place("Full", { hasHours: true, hasPhone: true }),
      place("Named", { nameMatches: true }),
      place("Deal", { hasOffer: true }),
    ];
    expect([...list].sort(comparator("rating")).map((p) => p.name)).toEqual(["Deal", "Named", "Full", "Bare"]);
  });
});

describe("applyView", () => {
  it("hides chains and counts them", () => {
    const result = applyView(
      ["chain", "local", "deal"],
      { showChains: false, hasOffers: true },
      (p) => p === "chain",
      (p) => p === "deal",
    );
    expect(result).toEqual({ kept: ["deal"], hiddenChains: 1, hiddenNoOffer: 1 });
  });
});

describe("query params", () => {
  it("round-trips a whole search", () => {
    const query = {
      keyword: "pizza",
      category: "restaurants",
      town: "millburn",
      minRating: 4,
      openNow: true,
      priceLevels: [1, 2],
      showChains: true,
      hasOffers: false,
      sort: "name",
      freeOnly: true,
    } satisfies Parameters<typeof queryToParams>[0];
    expect(queryFromParams(queryToParams(query))).toEqual(query);
  });
});
