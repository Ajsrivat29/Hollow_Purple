import { businessOnlySchema } from "@/lib/sites/api";
import { readJson } from "@/lib/server/sites/http";
import { handleSites } from "@/lib/server/sites/route";

/** POST /api/sites/publish — publish the saved draft at /b/<slug>. Refused while any check fails. */
export async function POST(req: Request) {
  return handleSites(req, { mutating: true }, async ({ svc, caller }) => {
    const input = await readJson(req, businessOnlySchema);
    return { body: await svc.publish(caller, input) };
  });
}
