import { after } from "next/server";

import { confirmEmailChangeSchema } from "@/lib/account/api";
import { handleAccount } from "@/lib/server/account/route";
import { accountCookie, expiredCookie } from "@/lib/server/account/session";
import { readJson } from "@/lib/server/sites/http";
import { OWNER_COOKIE } from "@/lib/server/sites/session";

/** POST /api/account/change-email/confirm { email, code } — moves the account, and tells the old address. */
export async function POST(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => {
    const input = await readJson(req, confirmEmailChangeSchema, 2_000);
    const moved = await rt.account.confirmEmailChange(caller, token, input);
    after(moved.notify);
    return {
      body: { account: moved.account },
      cookies: [accountCookie(moved.token, rt.env.production), expiredCookie(OWNER_COOKIE, rt.env.production)],
    };
  });
}
