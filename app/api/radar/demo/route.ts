import { handleAccount } from "@/lib/server/account/route";
import { bodyOf } from "@/lib/server/analytics/route";

/** POST /api/radar/demo {} — loads the three example messages. Demo businesses only. */
export async function POST(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => ({
    body: { board: await rt.radar.demo(token, caller, bodyOf(req)) },
  }));
}
