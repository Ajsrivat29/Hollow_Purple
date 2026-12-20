import { handleAccount } from "@/lib/server/account/route";
import { bodyOf, queryOf } from "@/lib/server/analytics/route";

/** GET /api/themes — "What customers keep saying" for the signed-in owner's business. Never calls a model. */
export async function GET(req: Request) {
  return handleAccount(req, { mutating: false }, async ({ rt, caller, token }) => ({
    body: { state: await rt.themes.state(token, caller, queryOf(req)) },
  }));
}

/** POST /api/themes { action: "refresh" } — reads new or edited reviews. Posts and sends nothing. */
export async function POST(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => ({
    body: { state: await rt.themes.act(token, caller, bodyOf(req, 2_000)) },
  }));
}
