import { after, type NextRequest } from "next/server";

import { errorJson, errorResponse } from "@/lib/server/errors";
import { getPlace } from "@/lib/server/places/search";
import { rateLimit } from "@/lib/server/rate-limit";
import { withSites } from "@/lib/server/sites/overlay-places";
import { visitCounter } from "@/lib/server/sites/runtime";

const PLACE_ID = /^[A-Za-z0-9_-]{1,300}$/;

/** GET /api/place/:id — fresh Place Details (New) for the detail sheet. */
export async function GET(req: NextRequest, ctx: RouteContext<"/api/place/[id]">) {
  const { id } = await ctx.params;
  if (!PLACE_ID.test(id)) return errorJson("INVALID_REQUEST", "Invalid place ID.", 400);

  const limited = await rateLimit(req);
  if (limited) return limited;

  try {
    const result = await getPlace(id);
    const [place] = await withSites([result.place]);
    // "view=1" is sent by the detail sheet, so only a person opening the listing counts.
    if (req.nextUrl.searchParams.get("view") === "1") after(visitCounter(req, id, "listing"));
    // Not cached by the browser: the website link and `canOfferSiteCreation` change the moment an owner
    // signs up, publishes or takes down a page. Server-side caches hold only the source listings, never these.
    return Response.json({ ...result, place }, { headers: { "Cache-Control": "private, no-cache" } });
  } catch (err) {
    return errorResponse(err);
  }
}
