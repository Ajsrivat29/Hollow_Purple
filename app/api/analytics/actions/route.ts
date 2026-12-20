import { handleAccount } from "@/lib/server/account/route";
import { bodyOf } from "@/lib/server/analytics/route";

/** POST /api/analytics/actions { insightId } — "Do it for me". */
export async function POST(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => ({
    body: { insights: await rt.analytics.act(token, caller, bodyOf(req)) },
  }));
}

/** DELETE /api/analytics/actions { insightId } — undoes a promotion it added. */
export async function DELETE(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => ({
    body: { insights: await rt.analytics.undo(token, caller, bodyOf(req)) },
  }));
}
