import { handleAccount } from "@/lib/server/account/route";
import { bodyOf, queryOf } from "@/lib/server/analytics/route";

/** A minute of speech, in any alphabet, with room to spare. */
const MAX_NOTE_BYTES = 10_000;

/** GET /api/voice — the signed-in owner's notes and what came of them. */
export async function GET(req: Request) {
  return handleAccount(req, { mutating: false }, async ({ rt, caller, token }) => ({
    body: { inbox: await rt.voice.inbox(token, caller, queryOf(req)) },
  }));
}

/** POST /api/voice { transcript, source } — turns a note into drafts. */
export async function POST(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => ({
    body: await rt.voice.submit(token, caller, bodyOf(req, MAX_NOTE_BYTES)),
  }));
}

/** DELETE /api/voice { entryId } — deletes a note and everything made from it. */
export async function DELETE(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => ({
    body: await rt.voice.remove(token, caller, bodyOf(req)),
  }));
}
