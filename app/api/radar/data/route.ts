import { handleAccount } from "@/lib/server/account/route";
import { bodyOf } from "@/lib/server/analytics/route";

/** DELETE /api/radar/data { confirm: "delete" } — deletes everything Reply Radar holds, and disconnects Gmail. */
export async function DELETE(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => ({
    body: { board: await rt.radar.wipe(token, caller, bodyOf(req)) },
  }));
}
