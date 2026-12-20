import { afterEach, describe, expect, it, vi } from "vitest";

import { createYelpClient } from "@/lib/server/places/yelp";

vi.mock("server-only", () => ({}));

const listing = {
  id: "local-test-bakery",
  name: "Hearth & Crumb Café",
  address: "61 South Livingston Avenue, Livingston",
  fullAddress: "61 South Livingston Avenue, Livingston, NJ 07039",
  locality: "Livingston",
  location: { lat: 40.797, lng: -74.315 },
  phone: "(973) 555-0123",
};
const business = {
  id: "hearth-test-id",
  name: listing.name,
  url: "https://www.yelp.com/biz/hearth-test?utm_source=yelp_api",
  coordinates: { latitude: listing.location.lat, longitude: listing.location.lng },
};
const key = "test-key";

function excerpt(text: string) {
  return {
    id: "excerpt-id",
    user: { name: "Casey T." },
    time_created: "2026-12-05 12:10:12",
    text,
    url: `${business.url}&hrid=excerpt-id`,
  };
}

afterEach(() => vi.useRealTimers());

describe("Yelp Places reviews", () => {
  it("matches the storefront securely and fetches updated excerpts after the cache expires", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-05T16:00:00Z"));
    let text = "Original review excerpt";
    const provider = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      return url.pathname.endsWith("/matches")
        ? Response.json({ businesses: [business] })
        : Response.json({ reviews: [excerpt(text), { ...excerpt("Unknown source"), url: "https://yelp.com.example/biz/other" }] });
    });
    const getReviews = createYelpClient(provider);

    const [first, shared] = await Promise.all([getReviews(listing, key), getReviews(listing, key)]);
    expect(shared).toBe(first);
    expect(first).toEqual({
      status: "matched",
      businessUrl: business.url,
      checkedAt: "2026-12-05T16:00:00.000Z",
      reviews: [{ id: "excerpt-id", author: "Casey T.", date: "2026-12-05", text, url: excerpt(text).url }],
    });
    const [request, options] = provider.mock.calls[0];
    const url = new URL(String(request));
    expect(url.origin).toBe("https://api.yelp.com");
    expect(url.pathname).toBe("/v3/businesses/matches");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      name: "Hearth & Crumb Cafe",
      address1: "61 South Livingston Avenue",
      city: "Livingston",
      postal_code: "07039",
      match_threshold: "strict",
    });
    expect(options).toMatchObject({ cache: "no-store", redirect: "error", headers: { Authorization: `Bearer ${key}` } });
    expect(String(provider.mock.calls[1][0])).toBe("https://api.yelp.com/v3/businesses/hearth-test-id/reviews?locale=en_US");

    text = "Updated review excerpt";
    vi.setSystemTime(new Date("2026-12-05T16:59:59Z"));
    expect(await getReviews(listing, key)).toBe(first);
    expect(provider).toHaveBeenCalledTimes(2);
    vi.setSystemTime(new Date("2026-12-05T17:01:00Z"));
    expect(await getReviews(listing, key)).toMatchObject({
      checkedAt: "2026-12-05T17:01:00.000Z",
      reviews: [{ text }],
    });
    expect(provider).toHaveBeenCalledTimes(4);
  });

  it.each([
    [{ ...business, name: "Neighboring Shop" }],
    [{ ...business, coordinates: { latitude: 41.01, longitude: -74.3 } }],
    [business, { ...business, id: "second-location" }],
  ].map((businesses) => ({ businesses })))("skips Yelp's review call without a unique nearby name match", async ({ businesses }) => {
    const provider = vi.fn<typeof fetch>(async () => Response.json({ businesses }));
    const getReviews = createYelpClient(provider);
    expect(await getReviews(listing, key)).toEqual({ status: "unmatched" });
    expect(provider).toHaveBeenCalledTimes(1);
  });

  it("backs off a throttled API and retries when the limit expires", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-05T16:00:00Z"));
    const provider = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "120" } }))
      .mockResolvedValueOnce(Response.json({ businesses: [] }));
    const getReviews = createYelpClient(provider);

    expect(await getReviews(listing, key)).toEqual({ status: "unavailable" });
    vi.setSystemTime(new Date("2026-12-05T16:01:59Z"));
    expect(await getReviews({ ...listing, id: "local-another" }, key)).toEqual({ status: "unavailable" });
    expect(provider).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date("2026-12-05T16:02:00Z"));
    expect(await getReviews(listing, key)).toEqual({ status: "unmatched" });
    expect(provider).toHaveBeenCalledTimes(2);
  });
});
