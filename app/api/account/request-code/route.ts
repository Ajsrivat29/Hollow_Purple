import { after } from "next/server";

import { requestCodeSchema } from "@/lib/account/api";
import { handleAccount } from "@/lib/server/account/route";
import { readJson } from "@/lib/server/sites/http";

/** POST /api/account/request-code { email } — the same answer for every email; mail goes only to registered ones. */
export async function POST(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller }) => {
    const input = await readJson(req, requestCodeSchema, 2_000);
    const { body, deliver } = await rt.account.requestCode(caller, input);
    after(deliver);
    return { body };
  });
}
