import { handleAccount } from "@/lib/server/account/route";
import { bodyOf } from "@/lib/server/analytics/route";

/**
 * POST /api/radar/send { id, version, confirmed? } — the owner's tap. Emails the
 * reply, or says how to send it from their own app. Nothing else sends.
 */
export async function POST(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => ({
    body: await rt.radar.send(token, caller, bodyOf(req)),
  }));
}
