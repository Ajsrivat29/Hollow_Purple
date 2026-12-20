import { handleAccount } from "@/lib/server/account/route";
import { bodyOf } from "@/lib/server/analytics/route";

/** POST /api/voice/answer { entryId, answer, source } — the reply to a clarifying question. */
export async function POST(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => ({
    body: await rt.voice.answer(token, caller, bodyOf(req, 10_000)),
  }));
}
