import { handleAccount } from "@/lib/server/account/route";
import { queryOf } from "@/lib/server/analytics/route";

/** GET /api/analytics/export?format=csv|pdf&range= — a file of the signed-in owner's own numbers. */
export async function GET(req: Request) {
  return handleAccount(req, { mutating: false }, async ({ rt, caller, token }) => {
    const file = await rt.analytics.export(token, caller, queryOf(req));
    return new Response(new Uint8Array(file.body), {
      headers: {
        "Content-Type": file.contentType,
        "Content-Disposition": `attachment; filename="${file.filename}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
}
