import { oneTapSchema, type OneTapOffer } from "@/lib/account/api";
import { landingFor } from "@/lib/account/landing";
import { handleAccount } from "@/lib/server/account/route";
import { accountCookie, expiredCookie } from "@/lib/server/account/session";
import { GoogleSignInError, newNonce, openTapNonce, sealTapNonce, TAP_COOKIE, tapCookie } from "@/lib/server/auth/google";
import { homeStart } from "@/lib/server/auth/route";
import { HttpError, readJson } from "@/lib/server/sites/http";
import { POLICIES } from "@/lib/server/sites/limits";
import { OWNER_COOKIE, readCookie } from "@/lib/server/sites/session";

/**
 * Google One Tap: the "Continue as …" card Google draws in the corner.
 *
 * GET gives the page what it needs to ask Google for the card, with a random
 * number (nonce) remembered in a signed cookie in this browser until it is used.
 */
export async function GET(req: Request) {
  return handleAccount(req, { mutating: false }, async ({ rt, caller }) => {
    const off: OneTapOffer = { enabled: false };
    // Google only draws its card on the address it was told about.
    const elsewhere = homeStart(req, rt.env.google?.appUrl, "/api/auth/google/onetap") !== null;
    if (!rt.google || elsewhere || !(await rt.limiter.checkAsync(`auth:google:tap:${caller.ip}`, POLICIES.read)).ok) return { body: off };
    // Kept while it has time left, so a second tab doesn't spoil the first one's card.
    const nonce = openTapNonce(readCookie(req.headers.get("cookie"), TAP_COOKIE), rt.secret) ?? newNonce();
    const body: OneTapOffer = { enabled: true, clientId: rt.google.clientId, nonce, scriptUrl: rt.google.oneTapScript };
    return { body, cookies: [tapCookie(sealTapNonce(nonce, rt.secret), rt.env.production)] };
  });
}

/**
 * POST { credential } — the ID token Google handed the page. It passes the same
 * checks as the redirect sign-in, plus the nonce this browser was given.
 */
export async function POST(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => {
    const { credential } = await readJson(req, oneTapSchema, 8_000);
    if (!rt.google) throw new HttpError(503, "UPSTREAM_ERROR", "Google sign-in isn't set up here yet.");
    if (!(await rt.limiter.checkAsync(`auth:google:tapin:${caller.ip}`, POLICIES.googleStartIp)).ok) {
      throw new HttpError(429, "RATE_LIMITED", "Too many sign-in attempts. Please wait a while and try again.");
    }
    const nonce = openTapNonce(readCookie(req.headers.get("cookie"), TAP_COOKIE), rt.secret);
    let identity;
    try {
      if (!nonce) throw new GoogleSignInError("bad_flow");
      identity = await rt.google.verifyIdToken(credential, nonce);
    } catch (err) {
      if (!(err instanceof GoogleSignInError)) throw err;
      // The reason only: never the token or the address.
      console.warn(`[auth] event=google_failed reason=${err.reason}`);
      throw new HttpError(401, "UNAUTHORIZED", "Google sign-in didn't work. Please try again.");
    }
    const signedIn = await rt.account.signInWithGoogle(caller, identity, token);
    return {
      body: { next: landingFor(signedIn.account) },
      cookies: [accountCookie(signedIn.token, rt.env.production), expiredCookie(OWNER_COOKIE, rt.env.production), tapCookie("", rt.env.production, 0)],
    };
  });
}
