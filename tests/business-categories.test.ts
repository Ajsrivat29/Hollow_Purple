import { describe, expect, it } from "vitest";

import { categorize, subcategoryLabel } from "@/config/business-categories";
import { MUNICIPALITIES, normalizeMunicipalityName } from "@/config/essex-municipalities";
import { isChainName } from "@/config/chains";
import { nameSimilarity, normalizeAddress, formatPhone } from "../scripts/lib/util.mts";

describe("categorize", () => {
  it.each([
    [{ amenity: "restaurant", cuisine: "pizza" }, "restaurants"],
    [{ amenity: "cafe" }, "cafes"],
    [{ shop: "bakery" }, "cafes"],
    [{ amenity: "fast_food", cuisine: "bagel" }, "cafes"],
    [{ amenity: "pub" }, "bars"],
    [{ shop: "hairdresser" }, "salons"],
    [{ shop: "beauty" }, "salons"],
    [{ shop: "car_repair" }, "auto-home"],
    [{ craft: "plumber" }, "auto-home"],
    [{ amenity: "dentist" }, "medical"],
    [{ healthcare: "physiotherapist" }, "medical"],
    [{ shop: "clothes" }, "retail"],
    [{ shop: "convenience" }, "groceries"],
    [{ leisure: "fitness_centre" }, "fitness"],
    [{ office: "lawyer" }, "professional"],
    [{ amenity: "veterinary" }, "pets"],
    [{ amenity: "childcare" }, "education"],
    [{ tourism: "hotel" }, "lodging"],
    [{ shop: "dry_cleaning" }, "services"],
    [{ craft: "tailor" }, "services"],
  ])("%j → %s", (tags, expected) => {
    expect(categorize(tags)?.category).toBe(expected);
  });

  it("skips vacant shops and unknown features", () => {
    expect(categorize({ shop: "vacant" })).toBeNull();
    expect(categorize({ building: "yes" })).toBeNull();
  });

  it("marks a bare shop=yes as vague", () => {
    expect(categorize({ shop: "yes" })).toEqual({ category: "retail", vague: true });
  });

  it("labels subcategories", () => {
    expect(subcategoryLabel({ amenity: "restaurant", cuisine: "italian" }, "Luigi's")).toBe("Italian restaurant");
    expect(subcategoryLabel({ shop: "hairdresser" }, "Joe's Barber Shop")).toBe("Barbershop");
    expect(subcategoryLabel({ shop: "hairdresser" }, "Studio 9")).toBe("Hair salon");
  });
});

describe("municipalities", () => {
  it("lists all 22 Essex County municipalities with unique slugs", () => {
    expect(MUNICIPALITIES).toHaveLength(22);
    expect(new Set(MUNICIPALITIES.map((m) => m.slug)).size).toBe(22);
  });

  it("strips legal suffixes from boundary names", () => {
    expect(normalizeMunicipalityName("Township of Livingston")).toBe("livingston");
    expect(normalizeMunicipalityName("South Orange Village Township")).toBe("south orange village");
    expect(normalizeMunicipalityName("Bloomfield Township")).toBe("bloomfield");
    expect(normalizeMunicipalityName("City of Orange Township")).toBe("orange");
  });
});

describe("pipeline helpers", () => {
  it("scores similar names high and different names low", () => {
    expect(nameSimilarity("joes pizza", "joes pizza")).toBe(1);
    // Near-misses (0.7–0.85) are flagged "possible-duplicate" rather than merged.
    expect(nameSimilarity("joes pizza", "joes pizzeria")).toBeGreaterThan(0.7);
    expect(nameSimilarity("joes pizza", "joes pizza")).toBeGreaterThanOrEqual(0.85);
    expect(nameSimilarity("joes pizza", "maple dental")).toBeLessThan(0.3);
  });

  it("compares addresses ignoring street-type spelling", () => {
    expect(normalizeAddress("12 Main Street")).toBe(normalizeAddress("12 main st."));
  });

  it("formats US phone numbers", () => {
    expect(formatPhone("+1 973-555-0101")).toBe("(973) 555-0101");
  });

  it("recognises blocklisted chains but not look-alike local names", () => {
    expect(isChainName("Starbucks")).toBe(true);
    expect(isChainName("Sal's Subway Deli")).toBe(false);
  });
});
