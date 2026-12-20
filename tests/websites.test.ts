import { describe, expect, it } from "vitest";

import { pageOfSites, WEBSITE_PAGE_SIZE, websiteQuerySchema } from "@/lib/websites";

const place = (id: string, name: string, website: string | null) => ({ id, name, typeLabel: "Shop", locality: "Millburn", website });

describe("the user dashboard's website list", () => {
  it("keeps only listings with a web address, ones made here first, then by name", () => {
    const list = pageOfSites(
      [place("1", "Zed", "https://zed.example/"), place("2", "No site", null), place("3", "Abe", "http://abe.example/"), place("4", "Mine", "/b/mine-x1y2")],
      0,
    );
    expect(list.total).toBe(3);
    expect(list.sites.map((s) => [s.name, s.madeHere])).toEqual([["Mine", true], ["Abe", false], ["Zed", false]]);
    expect(list.nextOffset).toBeNull();
  });

  it("never links to anything that isn't a web address or a page here", () => {
    expect(pageOfSites([place("1", "Bad", "javascript:alert(1)"), place("2", "Odd", "//evil.example"), place("3", "Data", "data:text/html,x")], 0).total).toBe(0);
  });

  it("hands them out a page at a time, with only public fields", () => {
    const many = Array.from({ length: WEBSITE_PAGE_SIZE + 2 }, (_, i) => place(String(i), `Shop ${String(i).padStart(2, "0")}`, "https://x.example/"));
    const first = pageOfSites(many, 0);
    expect(first.sites).toHaveLength(WEBSITE_PAGE_SIZE);
    expect(first.nextOffset).toBe(WEBSITE_PAGE_SIZE);
    expect(pageOfSites(many, first.nextOffset!).sites).toHaveLength(2);
    expect(Object.keys(first.sites[0]).sort()).toEqual(["id", "madeHere", "name", "town", "type", "url"]);
  });

  it("tidies a hand-written query instead of failing", () => {
    expect(websiteQuerySchema.parse({ q: "  pizza ", town: "nowhere", offset: "-4" })).toEqual({ q: "pizza", town: "essex", offset: 0 });
    expect(websiteQuerySchema.parse({ q: "x".repeat(200), town: "millburn", offset: "24" })).toMatchObject({ town: "millburn", offset: 24 });
  });
});
