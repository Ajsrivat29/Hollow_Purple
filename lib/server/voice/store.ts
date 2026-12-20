/**
 * Voice Inbox notes, one file each, inside the business's own analytics folder:
 *
 *   <dir>/<businessId>/voice/<entryId>.json
 *
 * Scoped the same way as the rest of that folder: notes are only reached through
 * `tenant(businessId).voice`, every row carries its business_id, and a row that
 * carries another is refused on the way in and dropped on the way out. Living in
 * that folder also means a released claim or a new claimant removes them, and an
 * owner who changes email keeps them.
 *
 * Only text is kept. Audio never reaches this server.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import path from "node:path";

import { z } from "zod";

import { VOICE_KEEP, voiceEntrySchema, type VoiceEntry } from "../../voice/types.ts";
import { ifMissing, readdir, readSavedJson, rm, writeAtomic } from "../storage/files.ts";

const rowSchema = voiceEntrySchema.extend({ business_id: z.string() });
export type VoiceRow = z.infer<typeof rowSchema>;

const ENTRY_ID = /^[a-f0-9]{16}$/;

export function voiceFolder(
  /** The business's own folder. */
  root: string,
  businessId: string,
  lock: <T>(key: string, fn: () => Promise<T>) => Promise<T>,
  warn: (line: string) => void,
) {
  const dir = path.join(root, "voice");
  const fileFor = (entryId: string) => path.join(dir, `${entryId}.json`);
  const locked = <T>(fn: () => Promise<T>) => lock(`voice:${businessId}`, fn);

  async function read(entryId: string): Promise<VoiceRow | null> {
    if (!ENTRY_ID.test(entryId)) return null;
    const row = rowSchema.safeParse(await readSavedJson(fileFor(entryId))); // missing or damaged: treated as nothing there
    if (!row.success || row.data.id !== entryId) return null;
    if (row.data.business_id !== businessId) {
      warn(`[voice] event=foreign_row_dropped business=${businessId}`);
      return null;
    }
    return row.data;
  }

  /** The note itself, without the column that scopes it. */
  const strip = (row: VoiceRow): VoiceEntry => voiceEntrySchema.parse(row);

  async function write(row: VoiceRow) {
    if (row.business_id !== businessId) throw new Error("refusing to store another business's note");
    await writeAtomic(fileFor(row.id), JSON.stringify(rowSchema.parse(row), null, 1));
  }

  async function rows(): Promise<VoiceRow[]> {
    const names = await readdir(dir).catch(ifMissing<string[]>([]));
    const found = await Promise.all(names.filter((n) => n.endsWith(".json")).map((n) => read(n.slice(0, -5))));
    return found.filter((r): r is VoiceRow => r !== null).sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  }

  return {
    /** Newest first. */
    list: async (): Promise<VoiceEntry[]> => (await rows()).map(strip),

    async get(entryId: string): Promise<VoiceEntry | null> {
      const row = await read(entryId);
      return row ? strip(row) : null;
    },

    add(entry: VoiceEntry): Promise<void> {
      return locked(async () => {
        await write({ ...entry, business_id: businessId });
        for (const old of (await rows()).slice(VOICE_KEEP)) await rm(fileFor(old.id), { force: true });
      });
    },

    /** Read, change and write under one lock. Null if the note is gone, so nothing brings a deleted one back. */
    change(entryId: string, edit: (entry: VoiceEntry) => VoiceEntry): Promise<VoiceEntry | null> {
      return locked(async () => {
        const row = await read(entryId);
        if (!row) return null;
        const next = voiceEntrySchema.parse(edit(strip(row)));
        await write({ ...next, id: row.id, business_id: businessId });
        return next;
      });
    },

    /** False if there was nothing to delete. */
    remove(entryId: string): Promise<boolean> {
      return locked(async () => {
        if (!(await read(entryId))) return false;
        await rm(fileFor(entryId), { force: true });
        return true;
      });
    },
  };
}
