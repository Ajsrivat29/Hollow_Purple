import { handleAccount } from "@/lib/server/account/route";
import { bodyOf, queryOf } from "@/lib/server/analytics/route";

/** GET /api/radar — the signed-in owner's ranked messages. */
export async function GET(req: Request) {
  return handleAccount(req, { mutating: false }, async ({ rt, caller, token }) => ({
    body: { board: await rt.radar.board(token, caller, queryOf(req)) },
  }));
}

/** PATCH /api/radar { contactForm } — switches the message form on the owner's website on or off. */
export async function PATCH(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => ({
    body: { board: await rt.radar.settings(token, caller, bodyOf(req)) },
  }));
}
