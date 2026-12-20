import { businessOnlySchema } from "@/lib/sites/api";
import { readJson } from "@/lib/server/sites/http";
import { handleSites } from "@/lib/server/sites/route";

/** POST /api/sites/takedown — remove the published page and the map's website link. */
export async function POST(req: Request) {
  return handleSites(req, { mutating: true }, async ({ svc, caller }) => {
    const input = await readJson(req, businessOnlySchema);
    const { site } = await svc.takedown(caller, input);
    return { body: { ok: true, site } };
  });
}
