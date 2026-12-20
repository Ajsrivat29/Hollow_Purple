import { handleAccount } from "@/lib/server/account/route";
import { bodyOf } from "@/lib/server/analytics/route";

/** POST /api/radar/style { sample, approve } — shows what would be learned, or keeps it once approved. */
export async function POST(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => ({
    body: await rt.radar.style(token, caller, bodyOf(req, 6_000)),
  }));
}

/** DELETE /api/radar/style {} — forgets the sample. */
export async function DELETE(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => ({
    body: { board: await rt.radar.removeStyle(token, caller, bodyOf(req)) },
  }));
}
