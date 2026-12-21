import type { NextRequest } from "next/server";

import { queryFromParams } from "@/lib/filters";
import { NEAR_HEADER, parseNear } from "@/lib/geo";
import { errorResponse } from "@/lib/server/errors";
import { searchPlaces } from "@/lib/server/places/search";
import { rateLimit } from "@/lib/server/rate-limit";
import { withSites } from "@/lib/server/sites/overlay-places";

/**
 * GET /api/search?keyword=&category=&town=&minRating=&openNow=1&price=1,2&cursor=
 * Searches local businesses from OpenStreetMap.
 * With sort=distance, the visitor's rounded location comes in the x-near header, so it stays out of logged addresses.
 */
export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const limited = await rateLimit(req);
  if (limited) return limited;

  try {
    const near = parseNear(req.headers.get(NEAR_HEADER)) ?? undefined;
    const result = await searchPlaces({ ...queryFromParams(params), near }, params.get("cursor"));
    // Mark which businesses already have a free website (never fails the search).
    const places = await withSites(result.places);
    // Not cached by the browser: the website link and `canOfferSiteCreation` change the moment an owner
    // signs up, publishes or takes down a page. Server-side caches hold only the source listings, never these.
    return Response.json({ ...result, places }, { headers: { "Cache-Control": "private, no-cache" } });
  } catch (err) {
    return errorResponse(err);
  }
}
