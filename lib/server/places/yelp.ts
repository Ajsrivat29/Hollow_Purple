import "server-only";

import { z } from "zod";

import { distanceMeters } from "@/lib/distance";
import { singleton, TtlCache } from "@/lib/server/cache";
import type { OsmPlace } from "@/lib/server/places/osm-normalize";
import { normalizeText } from "@/lib/server/places/text";
import type { YelpReviewsResponse } from "@/lib/yelp-reviews";

type Listing = Pick<OsmPlace, "id" | "name" | "address" | "fullAddress" | "locality" | "location" | "phone">;

const HOUR = 60 * 60_000;
const MINUTE = 60_000;
const unavailable = { status: "unavailable" } as const;
const unmatched = { status: "unmatched" } as const;

const yelpUrl = z.url().refine((value) => {
  const url = new URL(value);
  return url.protocol === "https:" && ["www.yelp.com", "yelp.com", "m.yelp.com"].includes(url.hostname) &&
    !url.username && !url.password && !url.port && /^\/biz\//.test(url.pathname);
});

const business = z.object({
  id: z.string().min(1).max(100),
  name: z.string(),
  url: yelpUrl,
  coordinates: z.object({ latitude: z.number(), longitude: z.number() }),
});
const review = z.object({
  id: z.string().min(1),
  text: z.string().trim().min(1),
  time_created: z.string().nullish(),
  url: yelpUrl,
  user: z.object({ name: z.string().trim().min(1) }),
});

function usPhone(value: string | null) {
  const digits = value?.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return digits?.length === 10 ? `+1${digits}` : "";
}

function matchRequest(listing: Listing): string | null {
  const city = listing.locality;
  const street = city && listing.address.endsWith(`, ${city}`) ? listing.address.slice(0, -city.length - 2) : "";
  const phone = usPhone(listing.phone);
  if (city && /^\d/.test(street)) {
    const clean = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").replace(/’/g, "'")
      .replace(/[^A-Za-z0-9 !#$%&+',./:?@]/g, " ").replace(/\s+/g, " ").trim().slice(0, 64);
    const params = new URLSearchParams({
      name: clean(listing.name), address1: clean(street), city: clean(city), state: "NJ", country: "US",
      match_threshold: "strict",
    });
    const zip = listing.fullAddress.match(/\bNJ\s+(\d{5})\b/)?.[1];
    if (zip) params.set("postal_code", zip);
    if (phone) params.set("phone", phone);
    if (params.get("name") && params.get("address1") && params.get("city")) return `/businesses/matches?${params}`;
  }
  return phone ? `/businesses/search/phone?${new URLSearchParams({ phone })}` : null;
}

class YelpServiceError extends Error {
  constructor(readonly status: number, readonly retryMs: number) {
    super(`Yelp API status ${status}`);
  }
}

export function createYelpClient(fetchImpl: typeof fetch = (...args) => fetch(...args)) {
  const cache = new TtlCache<Promise<YelpReviewsResponse>>(HOUR, 512);
  let nextAllowedAt = 0;
  let active = 0;

  async function read(key: string, path: string, missing: unknown) {
    const res = await fetchImpl(`https://api.yelp.com/v3${path}`, {
      cache: "no-store",
      redirect: "error",
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      signal: AbortSignal.timeout(5_000),
    });
    if (res.status === 404) return missing;
    if (!res.ok) {
      const retryAfter = res.headers.get("Retry-After");
      const seconds = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : 0;
      const date = retryAfter && !seconds ? Date.parse(retryAfter) - Date.now() : 0;
      throw new YelpServiceError(res.status, Math.max(MINUTE, seconds || date || 0));
    }
    return res.json();
  }

  return function getReviews(listing: Listing, key: string): Promise<YelpReviewsResponse> {
    const path = matchRequest(listing);
    if (!path) return Promise.resolve(unmatched);
    const cacheKey = `${listing.id}:${path}`;
    const hit = cache.get(cacheKey);
    if (hit) return hit;
    if (active >= 4 || Date.now() < nextAllowedAt) return Promise.resolve(unavailable);

    return cache.wrap(cacheKey, async () => {
      active++;
      try {
        const matches = z.object({ businesses: z.array(z.unknown()) }).parse(
          await read(key, path, { businesses: [] }),
        );
        // Require an unambiguous, nearby name match, even when Yelp suggests a result.
        const candidates = matches.businesses.flatMap((raw) => {
          const item = business.safeParse(raw);
          if (!item.success || normalizeText(item.data.name) !== normalizeText(listing.name)) return [];
          const { latitude, longitude } = item.data.coordinates;
          return distanceMeters(listing.location, { lat: latitude, lng: longitude }) <= 350 ? [item.data] : [];
        });
        if (candidates.length !== 1) return unmatched;
        const match = candidates[0];
        const { reviews } = z.object({ reviews: z.array(z.unknown()) }).parse(
          await read(key, `/businesses/${encodeURIComponent(match.id)}/reviews?locale=en_US`, { reviews: [] }),
        );

        return {
          status: "matched",
          businessUrl: match.url,
          checkedAt: new Date().toISOString(),
          reviews: reviews.flatMap((raw) => {
            const item = review.safeParse(raw);
            if (!item.success) return [];
            const { id, user, text, time_created, url } = item.data;
            const date = time_created?.match(/^\d{4}-\d{2}-\d{2}(?=T|\s|$)/)?.[0] ?? null;
            return [{ id, author: user.name, text, date, url }];
          }),
        };
      } catch (err) {
        if (err instanceof YelpServiceError && [401, 403, 429].includes(err.status)) {
          nextAllowedAt = Math.max(nextAllowedAt, Date.now() + (err.status === 429 ? err.retryMs : HOUR));
        }
        cache.set(cacheKey, Promise.resolve(unavailable), MINUTE);
        return unavailable;
      } finally {
        active--;
      }
    });
  };
}

export const getYelpReviews = singleton("yelpReviewsClient", () => createYelpClient());
