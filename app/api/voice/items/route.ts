import { handleAccount } from "@/lib/server/account/route";
import { bodyOf } from "@/lib/server/analytics/route";

/** PATCH /api/voice/items { entryId, itemId, action, title?, text? } — approve, edit, dismiss or restore a draft. */
export async function PATCH(req: Request) {
  return handleAccount(req, { mutating: true }, async ({ rt, caller, token }) => {
    const read = bodyOf(req, 4_000);
    let asked: unknown;
    const entry = await rt.voice.act(token, caller, async () => (asked = await read()));
    const item = entry.items.find((i) => i.id === (asked as { itemId?: string } | undefined)?.itemId);
    // The approval is saved already, so a problem adding the task is reported rather than undoing it.
    const task = item ? await (await rt.amicable()).followNote(req, item).then(() => true, (err: Error) => (console.error("[voice] event=task_failed", err.message), false)) : true;
    return { body: { entry, ...(task ? {} : { warning: "Saved, but Tasks couldn’t be updated. Try again in a moment." }) } };
  });
}
