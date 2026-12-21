import { businessToolRequest } from "@/lib/business-tools";
import { handleAccount } from "@/lib/server/account/route";
import { runBusinessTool } from "@/lib/server/business-tools";
import { audited } from "@/lib/server/ai/audit";
import { createToolModels } from "@/lib/server/ai/interactive";
import { limitToolRequests, reserveToolCall } from "@/lib/server/ai/tool-quota";
import { getLocalDataset } from "@/lib/server/places/osm";
import { HttpError, readJson } from "@/lib/server/sites/http";

/**
 * POST /api/business-tools — for the signed-in owner of the business only.
 * Not signed in is 401; a user who owns nothing, or an owner naming another
 * shop, is 404. Sign-in is checked before the request body is even read.
 */
export async function POST(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => {
    const owner = await rt.toolsDoor.resolve(token, caller);
    const input = await readJson(req, businessToolRequest, 4_096);
    await rt.toolsDoor.confirm(owner, caller, input.businessId);
    await limitToolRequests(caller.ip);
    const dataset = await getLocalDataset();
    if (!dataset) throw new HttpError(503, "UPSTREAM_ERROR", "The local business directory is currently unavailable.");
    const business = dataset.byId.get(input.businessId);
    if (!business || business.isChain) throw new HttpError(404, "NOT_FOUND", "That independent business wasn't found.");
    const { draft, review } = createToolModels(rt.ai(), reserveToolCall, req.signal);
    const result = await audited({ feature: `tool-${input.tool}`, businessId: business.id }, () => runBusinessTool(input, business, dataset.places, draft, review));
    return { body: result };
  });
}
