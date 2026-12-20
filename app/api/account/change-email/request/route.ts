import { changeEmailSchema } from "@/lib/account/api";
import { handleAccount } from "@/lib/server/account/route";
import { readJson } from "@/lib/server/sites/http";

/** POST /api/account/change-email/request { email } — mails a code to the new address. Needs a recent sign-in. */
export async function POST(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => {
    const input = await readJson(req, changeEmailSchema, 2_000);
    return { body: await rt.account.requestEmailChange(caller, token, input) };
  });
}
