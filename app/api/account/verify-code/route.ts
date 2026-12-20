import { verifyCodeSchema } from "@/lib/account/api";
import { handleAccount } from "@/lib/server/account/route";
import { accountCookie, expiredCookie } from "@/lib/server/account/session";
import { readJson } from "@/lib/server/sites/http";
import { OWNER_COOKIE } from "@/lib/server/sites/session";

/** POST /api/account/verify-code { email, code } — on success starts a session for that owner only. */
export async function POST(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => {
    const input = await readJson(req, verifyCodeSchema, 2_000);
    const signedIn = await rt.account.verifyCode(caller, input, token);
    return {
      body: { account: signedIn.account },
      // Any listing claims left in this browser are dropped, so it holds this owner's access and nothing else.
      cookies: [accountCookie(signedIn.token, rt.env.production), expiredCookie(OWNER_COOKIE, rt.env.production)],
    };
  });
}
