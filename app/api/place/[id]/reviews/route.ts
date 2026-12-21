import type { NextRequest } from "next/server";

import { DIRECTORY_PLACE_ID } from "@/lib/directory-place-id";
import { getYelpApiKey } from "@/lib/server/env";
import { errorJson } from "@/lib/server/errors";
import { isDemoMode } from "@/lib/server/places/google";
import { getLocalDataset } from "@/lib/server/places/osm";
import { getYelpReviews } from "@/lib/server/places/yelp";
import { rateLimit } from "@/lib/server/rate-limit";
import type { YelpReviewsResponse } from "@/lib/yelp-reviews";

const respond = (data: YelpReviewsResponse) => Response.json(data, { headers: { "Cache-Control": "no-store" } });

export async function GET(req: NextRequest, { params }: RouteContext<"/api/place/[id]/reviews">) {
  const { id } = await params;
  if (id.length > 128 || !DIRECTORY_PLACE_ID.test(id)) return errorJson("INVALID_REQUEST", "Invalid listing ID.", 400);

  const limited = await rateLimit(req);
  if (limited) return limited;

  const key = getYelpApiKey();
  if (!key || isDemoMode()) return respond({ status: "disabled" });

  const listing = (await getLocalDataset())?.byId.get(id);
  if (!listing || listing.isChain) return errorJson("NOT_FOUND", "That listing could not be found.", 404);
  return respond(await getYelpReviews(listing, key));
}
