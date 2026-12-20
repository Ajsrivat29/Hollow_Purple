import { describe, expect, it } from "vitest";

import { parseQuery, removeFieldFromQuery } from "@/lib/parser";

describe("parseQuery", () => {
  it("pizza in Millburn open now", () => {
    const q = parseQuery("pizza in Millburn open now");
    expect(q).toMatchObject({ keyword: "pizza", category: "restaurants", town: "millburn", openNow: true });
  });

  it("4.5+ star pharmacy near Livingston", () => {
    const q = parseQuery("4.5+ star pharmacy near Livingston");
    expect(q).toMatchObject({ keyword: "", category: "pharmacies", town: "livingston", minRating: 4.5 });
  });

  it("cheap sushi", () => {
    const q = parseQuery("cheap sushi");
    expect(q).toMatchObject({ keyword: "sushi", category: "restaurants", priceLevels: [1, 2] });
  });

  it("restaurants in Livingston", () => {
    expect(parseQuery("restaurants in Livingston")).toMatchObject({
      keyword: "",
      category: "restaurants",
      town: "livingston",
    });
  });

  it("pharmacy Millburn", () => {
    expect(parseQuery("pharmacy Millburn")).toMatchObject({ keyword: "", category: "pharmacies", town: "millburn" });
  });

  it("4.5 star bakery keeps 'bakery' as the search term", () => {
    expect(parseQuery("4.5 star bakery")).toMatchObject({ keyword: "bakery", category: "cafes", minRating: 4.5 });
  });

  it("recognises Short Hills, West Orange and NJ suffixes", () => {
    expect(parseQuery("coffee shop in short hills, nj").town).toBe("millburn");
    expect(parseQuery("tacos west orange").town).toBe("west-orange");
    expect(parseQuery("coffee shop in short hills").category).toBe("cafes");
  });

  it("maps ratings to the nearest available step", () => {
    expect(parseQuery("4 stars").minRating).toBe(4);
    expect(parseQuery("rated 4.7 or higher").minRating).toBe(4.5);
    expect(parseQuery("top rated barber").minRating).toBe(4.5);
    expect(parseQuery("highly rated dentist").minRating).toBe(4);
    expect(parseQuery("3 stars").minRating).toBe(0);
  });

  it("doesn't read plain numbers as ratings", () => {
    const q = parseQuery("route 10 diner");
    expect(q.minRating).toBeUndefined();
    expect(q.keyword).toBe("route 10 diner");
  });

  it("parses price symbols and words", () => {
    expect(parseQuery("$$ italian").priceLevels).toEqual([2]);
    expect(parseQuery("upscale steakhouse").priceLevels).toEqual([3, 4]);
  });

  it("doesn't treat 'opera' or 'opened' as open now", () => {
    expect(parseQuery("opera cafe").openNow).toBeUndefined();
  });

  it("keeps unknown words as the keyword and drops filler", () => {
    expect(parseQuery("find me the best piano lessons near Livingston")).toMatchObject({
      keyword: "piano lessons",
      town: "livingston",
    });
  });

  it("does not match category words inside other words", () => {
    // "seafood" is a restaurant specific; "food" inside it must not be consumed separately.
    expect(parseQuery("seafood").keyword).toBe("seafood");
  });
});

describe("removeFieldFromQuery", () => {
  it("strips the town phrase", () => {
    expect(removeFieldFromQuery("pizza in Millburn open now", "town")).toBe("pizza open now");
  });
  it("strips category words, including specifics", () => {
    expect(removeFieldFromQuery("pizza in Millburn", "category")).toBe("in Millburn");
  });
  it("strips rating phrases", () => {
    expect(removeFieldFromQuery("4.5+ star pharmacy near Livingston", "minRating")).toBe(
      "pharmacy near Livingston",
    );
  });
  it("strips trailing connectors", () => {
    expect(removeFieldFromQuery("sushi near Livingston", "town")).toBe("sushi");
  });
});
