import { handleAccount } from "@/lib/server/account/route";
import { bodyOf } from "@/lib/server/analytics/route";
import { redirectUri } from "@/lib/server/auth/route";
import { GMAIL_CALLBACK_PATH, gmailFlowCookie } from "@/lib/server/radar/gmail";

/** POST /api/radar/gmail { aiAllowed } — starts the owner's consent for read-only Gmail. */
export async function POST(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => {
    const { url, flow } = await rt.radar.gmailStart(token, caller, bodyOf(req), redirectUri(req, rt.env.google?.appUrl, GMAIL_CALLBACK_PATH));
    return { body: { url }, cookies: [gmailFlowCookie(flow, rt.env.production)] };
  });
}

/** DELETE /api/radar/gmail {} — disconnects: revokes at Google and deletes the Gmail messages. */
export async function DELETE(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => ({
    body: { board: await rt.radar.gmailDisconnect(token, caller, bodyOf(req)) },
  }));
}
