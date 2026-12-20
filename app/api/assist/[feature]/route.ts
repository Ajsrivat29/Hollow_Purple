import { handleAccount } from "@/lib/server/account/route";
import { bodyOf, queryOf } from "@/lib/server/analytics/route";

/** GET /api/assist/:feature — whether it can run for the signed-in owner's business, and its last result. Never calls a model. */
export async function GET(req: Request, ctx: RouteContext<"/api/assist/[feature]">) {
  const { feature } = await ctx.params;
  return handleAccount(req, { mutating: false }, async ({ rt, caller, token }) => ({
    body: { state: await rt.assist.state(token, caller, feature, queryOf(req)) },
  }));
}

/**
 * POST /api/assist/:feature
 *   { action: "run", request?, promotionId? } — writes it (AI when keys are set).
 *   { action: "approve", title, description } — Quiet-Hour Fill: puts the offer on the listing.
 *   { action: "undo" } — Quiet-Hour Fill: takes it off again.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/assist/[feature]">) {
  const { feature } = await ctx.params;
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => ({
    body: { result: await rt.assist.act(token, caller, feature, bodyOf(req, 4_000)) },
  }));
}
