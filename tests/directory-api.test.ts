import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";

import { GET as yelpReviews } from "@/app/api/place/[id]/reviews/route";
import { GET as placeDetails } from "@/app/api/place/[id]/route";
import { GET as thumbnail } from "@/app/api/place/[id]/thumbnail/route";
import { GET as search } from "@/app/api/search/route";
import { GET as publishedSite } from "@/app/b/[slug]/route";
import { businessToolRequest } from "@/lib/business-tools";
import { customerToolRequest } from "@/lib/customer-tools";
import { directionsUrl } from "@/lib/format";
import { customerEvidence } from "@/lib/server/customer-tools";
import { getSiteStore } from "@/lib/server/sites/store";
import type { PlaceResponse, SearchResponse } from "@/lib/types";

vi.mock("server-only", () => ({}));
// Route handlers are called directly here, outside a request, so work deferred with after() is skipped.
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: vi.fn() }));

let storeDir: string | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  if (storeDir) await rm(storeDir, { recursive: true, force: true });
});

it("keeps search pages, listing details and public sites working with no keys set", async () => {
  storeDir = await mkdtemp(path.join(tmpdir(), "essex-directory-test-"));
  vi.stubEnv("SESSION_SECRET", "");
  vi.stubEnv("SITES_DATA_DIR", storeDir);
  vi.stubEnv("PLACES_DEMO_MODE", "false");
  vi.stubEnv("AUTO_BUSINESS_IMAGES", "false");
  vi.spyOn(console, "log").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Test runs offline")));

  const url = "http://localhost/api/search?category=all&town=essex&sort=name";
  const first = await search(new NextRequest(url));
  expect(first.status).toBe(200);
  const page = await first.json() as SearchResponse;
  expect(page.source).toBe("osm");
  expect(page.places.length).toBeGreaterThan(0);
  expect(page.nextCursor).toBeTruthy();
  const response = await search(new NextRequest(`${url}&cursor=${page.nextCursor}`));
  expect(response.status).toBe(200);
  const secondPage = await response.json() as SearchResponse;
  expect(secondPage.total).toBe(page.total);
  const firstIds = new Set(page.places.map(({ id }) => id));
  expect(secondPage.places.some(({ id }) => firstIds.has(id))).toBe(false);

  const localResults = await search(new NextRequest("http://localhost/api/search?category=cafes&town=livingston&keyword=sweet%20kneads"));
  const localPage = await localResults.json() as SearchResponse;
  const added = localPage.places.find((listing) => listing.id === "local-sweet-kneads-livingston");
  expect(added).toMatchObject({ categoryId: "cafes", name: "Sweet Kneads by Ridhima", locality: "Livingston" });
  expect(new URL(directionsUrl(added!)).searchParams.get("destination")).toBe("40.794493,-74.315292");
  const localDetail = await placeDetails(new NextRequest(`http://localhost/api/place/${added!.id}`), { params: Promise.resolve({ id: added!.id }) });
  expect(localDetail.status).toBe(200);
  const { place: localPlace } = await localDetail.json() as PlaceResponse;
  expect(localPlace.hours).toContain("Sunday: 9:00 AM – 3:00 PM");
  expect(customerEvidence(localPlace).facts).toContainEqual(expect.objectContaining({ id: "address", source: localPlace.listingSourceUrl }));
  expect(customerToolRequest.safeParse({ tool: "visit", placeId: localPlace.id, question: "What hours are listed?" }).success).toBe(true);
  expect(businessToolRequest.safeParse({ tool: "partner", businessId: localPlace.id, goal: "weekday" }).success).toBe(true);

  for (const placeId of [localPlace.id, "osm-node-1229356216"]) {
    const image = await thumbnail(new Request(`http://localhost/api/place/${placeId}/thumbnail`), { params: Promise.resolve({ id: placeId }) });
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toBe("image/png");
    const png = Buffer.from(await image.arrayBuffer());
    expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([192, 192]);
  }
  const missingImage = await thumbnail(new Request("http://localhost/api/place/local-not-a-listing/thumbnail"), {
    params: Promise.resolve({ id: "local-not-a-listing" }),
  });
  expect(missingImage.status).toBe(404);

  const { id, name } = page.places[0];
  const slug = "published-shop-test";
  const store = getSiteStore(storeDir);
  await store.putHtml(slug, "<!doctype html><title>Published shop</title>");
  await store.update(id, (record) => ({
    ...record,
    siteStatus: "claimed",
    claimedBy: { channel: "email", masked: "o***@example.com", contactHash: "a".repeat(64), matchesRecord: false },
    claimVerifiedAt: new Date().toISOString(),
    siteSlug: slug,
    siteHtmlPath: `html/${slug}.html`,
  }));
  await store.update(id, (record) => ({ ...record, siteStatus: "published", websiteUrl: `/b/${slug}` }));

  const detail = await placeDetails(new NextRequest(`http://localhost/api/place/${id}`), { params: Promise.resolve({ id }) });
  expect(detail.status).toBe(200);
  const json = await detail.json() as PlaceResponse;
  expect(json.place).toMatchObject({ id, name, website: `/b/${slug}`, canOfferSiteCreation: false });
  const site = await publishedSite(new Request(`http://localhost/b/${slug}`), { params: Promise.resolve({ slug }) });
  expect(site.status).toBe(200);
  expect(await site.text()).toContain("<title>Published shop</title>");
  expect(warn.mock.calls.some(([message]) => String(message).includes("could not read site status"))).toBe(false);
});

it("keeps the Yelp link usable without a key and serves excerpts from the matching listing with a key", async () => {
  const id = "local-sweet-kneads-livingston";
  const request = () => yelpReviews(new NextRequest(`http://localhost/api/place/${id}/reviews`), {
    params: Promise.resolve({ id }),
  });
  const url = "https://www.yelp.com/biz/test-sweet-kneads";
  const provider = vi.fn<typeof fetch>(async (input) => {
    const endpoint = new URL(String(input));
    expect(endpoint.origin).toBe("https://api.yelp.com");
    return endpoint.pathname.endsWith("/matches") ? Response.json({ businesses: [{
      id: "test-sweet-kneads", name: "Sweet Kneads by Ridhima", url,
      coordinates: { latitude: 40.794493, longitude: -74.315292 },
    }] }) : Response.json({ reviews: [{
      id: "sample", url: `${url}?hrid=sample`, text: "Review excerpt", user: { name: "Alex R." },
    }] });
  });
  vi.stubGlobal("fetch", provider);
  vi.stubEnv("PLACES_DEMO_MODE", "false");
  vi.stubEnv("YELP_API_KEY", "");
  expect(await (await request()).json()).toEqual({ status: "disabled" });
  expect(provider).not.toHaveBeenCalled();

  vi.stubEnv("YELP_API_KEY", "test-yelp-credential-abcdefg");
  const response = await request();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toMatchObject({
    status: "matched", businessUrl: url, reviews: [{ id: "sample", author: "Alex R.", text: "Review excerpt" }],
  });
  expect(provider).toHaveBeenCalledTimes(2);
});
