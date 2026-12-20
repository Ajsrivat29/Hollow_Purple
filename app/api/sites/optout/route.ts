import { optOutSchema } from "@/lib/sites/api";
import { readJson } from "@/lib/server/sites/http";
import { handleSites } from "@/lib/server/sites/route";

/** POST /api/sites/optout — the opt-out link on an unclaimed draft. Public, rate limited, reveals nothing. */
export async function POST(req: Request) {
  return handleSites(req, { mutating: true }, async ({ svc, caller }) => {
    const input = await readJson(req, optOutSchema);
    await svc.optOut(caller, input);
    return { body: { ok: true } };
  });
}
