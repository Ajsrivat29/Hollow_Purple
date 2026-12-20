import { businessIdSchema } from "@/lib/sites/schemas";
import { HttpError } from "@/lib/server/sites/http";
import { handleSites } from "@/lib/server/sites/route";

/** GET /api/sites/:businessId — the owner's draft and status. 401 unless this browser verified the business. */
export async function GET(req: Request, ctx: RouteContext<"/api/sites/[businessId]">) {
  return handleSites(req, { mutating: false }, async ({ svc, caller }) => {
    const { businessId } = await ctx.params;
    const id = businessIdSchema.safeParse(businessId);
    if (!id.success) throw new HttpError(400, "INVALID_REQUEST", "Invalid business id.");
    return { body: await svc.getState(caller, id.data) };
  });
}
