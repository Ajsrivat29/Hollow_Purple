import { undoRequestSchema } from "@/lib/sites/api";
import { readJson } from "@/lib/server/sites/http";
import { handleSites } from "@/lib/server/sites/route";

/** POST /api/sites/undo — brings back the draft as it was before the last change. Undoing again redoes it. */
export async function POST(req: Request) {
  return handleSites(req, { mutating: true }, async ({ svc, caller }) => {
    const input = await readJson(req, undoRequestSchema);
    return { body: await svc.undo(caller, input) };
  });
}
