import { ACCOUNT_COOKIE } from "@/lib/server/account/session";
import { redirect, redirectUri } from "@/lib/server/auth/route";
import { GMAIL_CALLBACK_PATH, GMAIL_FLOW_COOKIE, gmailFlowCookie } from "@/lib/server/radar/gmail";
import { clientIp } from "@/lib/server/sites/http";
import { getRuntime } from "@/lib/server/sites/runtime";
import { readCookie } from "@/lib/server/sites/session";

/** GET /api/radar/gmail/callback — Google's answer to the owner's consent. */
export async function GET(req: Request) {
  const cookies = req.headers.get("cookie");
  const ip = clientIp(req);
  const params = new URL(req.url).searchParams;
  let done: string[] = [];
  try {
    const rt = getRuntime();
    // The attempt is spent whatever happens next.
    done = [gmailFlowCookie("", rt.env.production, 0)];
    const outcome = await rt.radar.gmailFinish(
      readCookie(cookies, ACCOUNT_COOKIE),
      { ip },
      { code: params.get("code"), state: params.get("state"), error: params.get("error"), cookie: readCookie(cookies, GMAIL_FLOW_COOKIE) },
      redirectUri(req, rt.env.google?.appUrl, GMAIL_CALLBACK_PATH),
    );
    return redirect(`/account/radar?gmail=${outcome}`, done);
  } catch (err) {
    // The reason only: never the code, the token or an address.
    console.warn(`[radar] event=gmail_callback_failed reason=${(err as Error).name}`);
    return redirect("/account/radar?gmail=failed", done);
  }
}
