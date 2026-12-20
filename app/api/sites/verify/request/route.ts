import { verifyRequestSchema } from "@/lib/sites/api";
import { readJson } from "@/lib/server/sites/http";
import { handleSites } from "@/lib/server/sites/route";

/** POST /api/sites/verify/request — email a one-time code to the owner. */
export async function POST(req: Request) {
  return handleSites(req, { mutating: true }, async ({ svc, caller }) => {
    const input = await readJson(req, verifyRequestSchema);
    return { body: await svc.requestCode(caller, input) };
  });
}
