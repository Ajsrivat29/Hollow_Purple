import { handleAccount } from "@/lib/server/account/route";
import { ACCOUNT_COOKIE, expiredCookie } from "@/lib/server/account/session";
import { OWNER_COOKIE } from "@/lib/server/sites/session";

/** POST /api/account/logout — ends the session on the server and clears this browser's owner cookies. */
export async function POST(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => {
    await rt.account.logout(caller, token);
    return { body: { ok: true }, cookies: [expiredCookie(ACCOUNT_COOKIE, rt.env.production), expiredCookie(OWNER_COOKIE, rt.env.production)] };
  });
}
