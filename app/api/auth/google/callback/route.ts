import { landingFor } from "@/lib/account/landing";
import { ACCOUNT_COOKIE, accountCookie, expiredCookie } from "@/lib/server/account/session";
import { FLOW_COOKIE, flowCookie, GoogleSignInError, openFlow } from "@/lib/server/auth/google";
import { redirect, redirectUri } from "@/lib/server/auth/route";
import { clientIp, HttpError } from "@/lib/server/sites/http";
import { getRuntime } from "@/lib/server/sites/runtime";
import { OWNER_COOKIE, readCookie } from "@/lib/server/sites/session";

/**
 * GET /api/auth/google/callback — Google's answer. On success the person gets a
 * server session and goes to their own dashboard (see landingFor).
 */
export async function GET(req: Request) {
  const cookies = req.headers.get("cookie");
  const ip = clientIp(req);
  const params = new URL(req.url).searchParams;
  let done: string[] = [];
  try {
    const rt = getRuntime();
    // The attempt is spent whatever happens next.
    done = [flowCookie("", rt.env.production, 0)];
    if (!rt.google) return redirect("/account?google=unavailable", done);
    const flow = openFlow(readCookie(cookies, FLOW_COOKIE), params.get("state"), rt.secret);
    const code = params.get("code");
    if (!code) return redirect(`/account?google=${params.get("error") === "access_denied" ? "cancelled" : "failed"}`, done);
    const identity = await rt.google.signIn(code, flow, redirectUri(req, rt.env.google?.appUrl));
    const { token, account } = await rt.account.signInWithGoogle({ ip }, identity, readCookie(cookies, ACCOUNT_COOKIE));
    return redirect(landingFor(account), [...done, accountCookie(token, rt.env.production), expiredCookie(OWNER_COOKIE, rt.env.production)]);
  } catch (err) {
    // The reason only: never the code, the token or the address.
    console.warn(`[auth] event=google_failed reason=${err instanceof GoogleSignInError ? err.reason : (err as Error).name}`);
    const why =
      err instanceof GoogleSignInError && err.reason === "unverified_email"
        ? "unverified"
        : err instanceof HttpError && err.status === 409
          ? "use_code"
          : err instanceof HttpError && err.status === 429
            ? "busy"
            : "failed";
    return redirect(`/account?google=${why}`, done);
  }
}
