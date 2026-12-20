import { handleAccount } from "@/lib/server/account/route";
import { bodyOf } from "@/lib/server/analytics/route";

/** POST /api/analytics/import { source, csv } — replaces what was uploaded for that source. */
export async function POST(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => ({
    body: await rt.analytics.importData(token, caller, bodyOf(req, 1_500_000)),
  }));
}

/** DELETE /api/analytics/import { source } — removes the upload. */
export async function DELETE(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => ({
    body: await rt.analytics.removeImport(token, caller, bodyOf(req)),
  }));
}
