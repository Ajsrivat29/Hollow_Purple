import { handleAccount } from "@/lib/server/account/route";
import { bodyOf } from "@/lib/server/analytics/route";

/** POST /api/analytics/business { position } — which of the owner's own businesses to show. */
export async function POST(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => ({
    body: await rt.analytics.switchBusiness(token, caller, bodyOf(req)),
  }));
}
