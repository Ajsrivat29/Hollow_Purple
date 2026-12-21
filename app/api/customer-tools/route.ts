import { customerToolRequest } from "@/lib/customer-tools";
import { audited } from "@/lib/server/ai/audit";
import { createToolModels } from "@/lib/server/ai/interactive";
import { limitToolRequests, reserveToolCall } from "@/lib/server/ai/tool-quota";
import { customerEvidence, runCustomerTool } from "@/lib/server/customer-tools";
import { getActiveOffers, getDemoOffers } from "@/lib/server/offers";
import { demoDetails } from "@/lib/server/places/demo";
import { isDemoMode } from "@/lib/server/places/google";
import { toDetails as demoToDetails } from "@/lib/server/places/normalize";
import { getLocalDataset } from "@/lib/server/places/osm";
import { toDetails } from "@/lib/server/places/osm-normalize";
import { assertSameOrigin, clientIp, HttpError, readJson, toResponse } from "@/lib/server/sites/http";
import { getRuntime } from "@/lib/server/sites/runtime";

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    await limitToolRequests(clientIp(req));
    const input = await readJson(req, customerToolRequest, 4_096);
    const ids = input.tool === "match" ? [...new Set(input.places)] : [input.placeId];
    const listings: ReturnType<typeof customerEvidence>[] = [];
    if (isDemoMode()) {
      const offers = await getDemoOffers();
      for (const id of ids) {
        const place = demoDetails(id);
        if (!place) continue;
        const listing = demoToDetails(place, () => offers(id)[0] ?? null);
        if (!listing.isChain) listings.push(customerEvidence(listing));
      }
    } else {
      const [dataset, offers] = await Promise.all([getLocalDataset(), getActiveOffers()]);
      if (!dataset) throw new HttpError(503, "UPSTREAM_ERROR", "The local directory is temporarily unavailable.");
      for (const id of ids) {
        const place = dataset.byId.get(id);
        if (!place || place.isChain) continue;
        const active = offers(place);
        listings.push(customerEvidence({ ...toDetails(place, () => active[0] ?? null), offers: active }));
      }
    }
    if (listings.length < (input.tool === "match" ? 2 : 1)) {
      throw new HttpError(404, "NOT_FOUND", input.tool === "match" ? "Find at least two directory results to compare." : "That listing is unavailable.");
    }

    const { draft, review } = createToolModels(getRuntime().ai(), reserveToolCall, req.signal);
    const result = await audited({ feature: `tool-${input.tool}`, businessId: listings[0].id }, () => runCustomerTool(input, listings, draft, review));
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return toResponse(error);
  }
}
