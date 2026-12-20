import { handleAccount } from "@/lib/server/account/route";
import { bodyOf } from "@/lib/server/analytics/route";

/** PATCH /api/voice/items { entryId, itemId, action, title?, text? } — approve, edit, dismiss or restore a draft. */
export async function PATCH(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => ({
    body: { entry: await rt.voice.act(token, caller, bodyOf(req, 4_000)) },
  }));
}
