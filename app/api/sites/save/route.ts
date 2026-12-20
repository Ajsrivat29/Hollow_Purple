import { saveRequestSchema } from "@/lib/sites/api";
import { readJson } from "@/lib/server/sites/http";
import { handleSites } from "@/lib/server/sites/route";

/** PUT /api/sites/save — save the owner's edits. The page is rebuilt and checked on the server. */
export async function PUT(req: Request) {
  return handleSites(req, { mutating: true }, async ({ svc, caller }) => {
    const input = await readJson(req, saveRequestSchema);
    return { body: await svc.save(caller, input) };
  });
}
