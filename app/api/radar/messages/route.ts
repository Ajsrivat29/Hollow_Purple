import { handleAccount } from "@/lib/server/account/route";
import { bodyOf } from "@/lib/server/analytics/route";

/** A pasted message in any alphabet, with room to spare. */
const MAX_MESSAGE_BYTES = 24_000;

/** POST /api/radar/messages { message, name?, replyTo?, subject? } — adds a pasted message. */
export async function POST(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => ({
    body: { board: await rt.radar.paste(token, caller, bodyOf(req, MAX_MESSAGE_BYTES)) },
  }));
}

/** PATCH /api/radar/messages { id, action, … } — edit, snooze, wake, dismiss, reopen, not_spam or sent_myself. */
export async function PATCH(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => ({
    body: { board: await rt.radar.act(token, caller, bodyOf(req, 8_000)) },
  }));
}

/** DELETE /api/radar/messages { id } — deletes one message and its reply. */
export async function DELETE(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => ({
    body: { board: await rt.radar.remove(token, caller, bodyOf(req)) },
  }));
}
