import type { WhoAmI } from "@/lib/account/api";
import { handleAccount } from "@/lib/server/account/route";

/** GET /api/auth/me — name and role of whoever is signed in (or nobody), and which ways of signing in work here. */
export async function GET(req: Request) {
  return handleAccount(req, { mutating: false }, async ({ rt, caller, token }) => {
    const body: WhoAmI = { user: await rt.account.whoAmI(caller, token), google: rt.google !== null, emailCodes: rt.env.mail !== null };
    return { body };
  });
}
