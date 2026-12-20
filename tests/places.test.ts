import { describe, expect, it } from "vitest";

import { classifyPlace, placeMatchesCategory, RULE_BY_ID } from "@/config/osm-categories";
import { formatPhone, normalizeElements, safeWebUrl, type OsmElement } from "@/lib/server/places/osm-normalize";
import { matchesKeyword } from "@/lib/server/places/text";

/** A square boundary, as four separate edges like the map server sends them. */
function square(name: string, level: string, south: number, west: number, north: number, east: number): OsmElement {
  const corners = [
    { lat: south, lon: west },
    { lat: south, lon: east },
    { lat: north, lon: east },
    { lat: north, lon: west },
  ];
  return {
    type: "relation",
    id: Number(level),
    tags: { boundary: "administrative", admin_level: level, name },
    members: corners.map((c, i) => ({ type: "way", geometry: [c, corners[(i + 1) % 4]] })),
  };
}

const node = (id: number, lat: number, lon: number, tags: Record<string, string>): OsmElement => ({
  type: "node",
  id,
  lat,
  lon,
  tags,
});

const elements: OsmElement[] = [
  square("Essex County", "6", 40.0, -75.0, 41.0, -74.0),
  square("Millburn", "8", 40.0, -75.0, 40.5, -74.5),
  node(1, 40.2, -74.8, {
    name: "Corner Pizza",
    amenity: "restaurant",
    cuisine: "pizza",
    "addr:housenumber": "12",
    "addr:street": "Main Street",
    "addr:postcode": "07041",
    phone: "+1 973-555-0101",
    website: "cornerpizza.example",
    opening_hours: "Mo-Su 11:00-22:00",
  }),
  node(2, 40.9, -74.1, { name: "Hilltop Cuts", shop: "hairdresser", website: "javascript:alert(1)" }),
  node(3, 42.0, -74.5, { name: "Out Of County", shop: "bakery" }),
  node(4, 40.2, -74.8, { shop: "bakery" }),
];

describe("normalizeElements", () => {
  const places = normalizeElements(elements);
  const [pizza, salon] = places;

  it("keeps named places inside the county", () => {
    expect(places.map((p) => p.name)).toEqual(["Corner Pizza", "Hilltop Cuts"]);
  });

  it("builds display fields and works out the town from its boundary", () => {
    expect(pizza).toMatchObject({
      id: "osm-node-1",
      typeLabel: "Pizza restaurant",
      address: "12 Main Street, Millburn",
      fullAddress: "12 Main Street, Millburn, NJ 07041",
      locality: "Millburn",
      towns: ["millburn"],
      phone: "(973) 555-0101",
      website: "https://cornerpizza.example/",
      mapsUrl: "https://www.openstreetmap.org/node/1",
    });
    expect(salon.towns).toEqual([]);
    expect(salon.website).toBeNull();
  });

  it("matches search words, plurals and synonyms", () => {
    expect(matchesKeyword(pizza.searchText, "pizzas")).toBe(true);
    expect(matchesKeyword(salon.searchText, "haircut")).toBe(true);
    expect(matchesKeyword(salon.searchText, "pizza")).toBe(false);
  });

  it("fails loudly without the county boundary", () => {
    expect(() => normalizeElements(elements.slice(1))).toThrow(/county boundary/);
  });
});

describe("categories", () => {
  const matches = (id: keyof typeof RULE_BY_ID, types: string[], name = "X") =>
    placeMatchesCategory(RULE_BY_ID[id], types, name);

  it("keeps the retail catch-all away from shops other categories claim", () => {
    expect(matches("retail", ["shop=kitchenware"])).toBe(true);
    expect(matches("retail", ["shop=supermarket"])).toBe(false);
    expect(matches("groceries", ["shop=supermarket"])).toBe(true);
  });

  it("spots urgent care by name, but only for health-care places", () => {
    expect(classifyPlace(["amenity=clinic"], "Summit Urgent Care")).toBe("hospitals");
    expect(classifyPlace(["amenity=clinic"], "Family Practice")).toBe("doctors");
    expect(matches("hospitals", ["shop=clothes"], "Walk In Closet")).toBe(false);
  });

  it("labels coffee and bagel counters as cafés", () => {
    expect(classifyPlace(["cuisine=bagel", "amenity=fast_food"], "Bagel Stop")).toBe("cafes");
    expect(matches("restaurants", ["cuisine=bagel", "amenity=fast_food"])).toBe(true);
  });
});

describe("untrusted map values", () => {
  it.each([
    ["javascript:alert(1)", null],
    ["data:text/html,hi", null],
    ["not a url", null],
    ["example.com/menu", "https://example.com/menu"],
    ["http://example.com; http://other.example", "http://example.com/"],
  ])("website %j → %j", (raw, expected) => {
    expect(safeWebUrl(raw)).toBe(expected);
  });

  it("formats US phone numbers", () => {
    expect(formatPhone("1-973-555-0199")).toBe("(973) 555-0199");
    expect(formatPhone("call us")).toBeNull();
  });
});
