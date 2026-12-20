import { handleAccount } from "@/lib/server/account/route";
import { ACCOUNT_COOKIE, expiredCookie } from "@/lib/server/account/session";
import type { ApiErrorBody } from "@/lib/types";

const SIGNED_OUT: ApiErrorBody = { error: { code: "UNAUTHORIZED", message: "You're not signed in." } };

/** GET /api/account/session — the signed-in owner's account, scoped to their businesses. 401 otherwise. */
export async function GET(req: Request) {
  return handleAccount(req, { mutating: false }, async ({ rt, caller, token }) => {
    const account = await rt.account.current(caller, token);
    if (account) return { body: { account } };
    // Clear a cookie that no longer opens anything.
    return { body: SIGNED_OUT, status: 401, cookies: token ? [expiredCookie(ACCOUNT_COOKIE, rt.env.production)] : [] };
  });
}
