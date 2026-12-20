import { regenerateRequestSchema } from "@/lib/sites/api";
import { readJson } from "@/lib/server/sites/http";
import { handleSites } from "@/lib/server/sites/route";

/** POST /api/sites/regenerate — rewrite one section of the draft. */
export async function POST(req: Request) {
  return handleSites(req, { mutating: true }, async ({ svc, caller }) => {
    const input = await readJson(req, regenerateRequestSchema);
    return { body: await svc.regenerate(caller, input) };
  });
}
