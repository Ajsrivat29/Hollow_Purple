import { handleAccount } from "@/lib/server/account/route";
import { queryOf } from "@/lib/server/analytics/route";

/** GET /api/analytics/insights — today's headline and recommendations, made once a day. */
export async function GET(req: Request) {
  return handleAccount(req, { mutating: false }, async ({ rt, caller, token }) => ({
    body: { insights: await rt.analytics.insights(token, caller, queryOf(req)) },
  }));
}
