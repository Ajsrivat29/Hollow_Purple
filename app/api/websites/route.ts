import type { NextRequest } from "next/server";

import { errorResponse } from "@/lib/server/errors";
import { allListings } from "@/lib/server/places/search";
import { rateLimit } from "@/lib/server/rate-limit";
import { withSites } from "@/lib/server/sites/overlay-places";
import { pageOfSites, websiteQuerySchema } from "@/lib/websites";

/** GET /api/websites?q=&town=&offset= — every local business website, for the user dashboard. Public listing data only. */
export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const limited = await rateLimit(req);
  if (limited) return limited;

  try {
    const query = websiteQuerySchema.parse({ q: params.get("q") ?? "", town: params.get("town") ?? "essex", offset: params.get("offset") ?? 0 });
    // Published free websites are laid over the listings first, so they count too.
    const places = await withSites(await allListings({ keyword: query.q, town: query.town }));
    return Response.json(pageOfSites(places, query.offset), { headers: { "Cache-Control": "private, no-cache" } });
  } catch (err) {
    return errorResponse(err);
  }
}
