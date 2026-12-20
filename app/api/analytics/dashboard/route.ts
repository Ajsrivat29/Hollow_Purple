import { handleAccount } from "@/lib/server/account/route";
import { queryOf } from "@/lib/server/analytics/route";

/** GET /api/analytics/dashboard?range=today|7d|30d|custom&from=&to= — the signed-in owner's own numbers. */
export async function GET(req: Request) {
  return handleAccount(req, { mutating: false }, async ({ rt, caller, token }) => ({
    body: { dashboard: await rt.analytics.dashboard(token, caller, queryOf(req)) },
  }));
}
