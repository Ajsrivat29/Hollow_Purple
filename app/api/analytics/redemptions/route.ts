import { handleAccount } from "@/lib/server/account/route";
import { bodyOf } from "@/lib/server/analytics/route";

/** POST /api/analytics/redemptions { promotionId, count, amount? } — "someone used my deal". */
export async function POST(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => ({
    body: await rt.analytics.logRedemption(token, caller, bodyOf(req)),
  }));
}
