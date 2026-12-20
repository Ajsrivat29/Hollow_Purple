import { chooseBusinessSchema } from "@/lib/account/api";
import { handleAccount } from "@/lib/server/account/route";
import { readJson } from "@/lib/server/sites/http";

/** POST /api/account/business { businessId } — an owner of several picks which one this session works on. Only their own. */
export async function POST(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => {
    const input = await readJson(req, chooseBusinessSchema, 500);
    return { body: { account: await rt.account.chooseBusiness(caller, token, input) } };
  });
}
