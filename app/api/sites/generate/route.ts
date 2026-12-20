import { generateRequestSchema } from "@/lib/sites/api";
import { readJson } from "@/lib/server/sites/http";
import { handleSites } from "@/lib/server/sites/route";

/** POST /api/sites/generate — plan, write, check and review a new draft (about 5 AI calls). */
export async function POST(req: Request) {
  return handleSites(req, { mutating: true }, async ({ svc, caller }) => {
    const input = await readJson(req, generateRequestSchema);
    return { body: await svc.generate(caller, input) };
  });
}
