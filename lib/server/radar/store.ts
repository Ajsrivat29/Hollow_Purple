/**
 * Reply Radar's files, inside the business's own analytics folder:
 *
 *   <dir>/<businessId>/radar/settings.json       voice sample, form switch, Gmail
 *   <dir>/<businessId>/radar/messages/<id>.json  one inbound message each
 *
 * Scoped like the rest of that folder: reached only through
 * `tenant(businessId).radar`, every file carries its business_id, and one that
 * carries another is refused on the way in and dropped on the way out. A
 * released claim or a new claimant removes the lot.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import path from "node:path";

import { z } from "zod";

import { messageSchema, RADAR_KEEP, styleSchema, type Message } from "../../radar/types.ts";
import { ifMissing, readdir, readSavedJson, rm, writeAtomic } from "../storage/files.ts";

const messageRow = messageSchema.extend({
  business_id: z.string(),
  /** Gmail's ids, so the owner's own reply there can be noticed. Never sent to the browser. */
  external: z.object({ id: z.string(), threadId: z.string() }).nullable(),
});
export type MessageRow = z.infer<typeof messageRow>;

const gmailSchema = z.object({
  /** Fingerprint of the owner who connected it. Nobody else ever uses the connection. */
  owner: z.string(),
  address: z.string().max(200),
  /** Google's refresh token, encrypted. */
  refresh: z.string(),
  connectedAt: z.number(),
  aiAllowed: z.boolean(),
  lastSyncAt: z.number().nullable(),
});
export type GmailLink = z.infer<typeof gmailSchema>;

const settingsRow = z.object({
  business_id: z.string(),
  style: styleSchema.extend({ approvedAt: z.number() }).nullable(),
  contactForm: z.boolean(),
  gmail: gmailSchema.nullable(),
  /** Gmail ids already brought in, so a message the owner deleted stays deleted. */
  seen: z.array(z.string()),
  lastCheck: z.object({ at: z.number(), label: z.string(), notes: z.array(z.string()) }).nullable(),
  /** The New Jersey day of the last morning run. */
  morningDay: z.string().nullable(),
});
export type RadarSettings = z.infer<typeof settingsRow>;

const MESSAGE_ID = /^[a-f0-9]{16}$/;
const SEEN_KEPT = 1000;

export function radarFolder(root: string, businessId: string, lock: <T>(key: string, fn: () => Promise<T>) => Promise<T>, warn: (line: string) => void) {
  const dir = path.join(root, "radar");
  const messagesDir = path.join(dir, "messages");
  const settingsFile = path.join(dir, "settings.json");
  const fileFor = (id: string) => path.join(messagesDir, `${id}.json`);
  const locked = <T>(fn: () => Promise<T>) => lock(`radar:${businessId}`, fn);

  const blank = (): RadarSettings => ({ business_id: businessId, style: null, contactForm: false, gmail: null, seen: [], lastCheck: null, morningDay: null });

  const readJson = readSavedJson; // missing or damaged: treated as nothing there

  async function settings(): Promise<RadarSettings> {
    const parsed = settingsRow.safeParse(await readJson(settingsFile));
    if (!parsed.success) return blank();
    if (parsed.data.business_id !== businessId) {
      warn(`[radar] event=foreign_settings_dropped business=${businessId}`);
      return blank();
    }
    return parsed.data;
  }

  async function read(id: string): Promise<MessageRow | null> {
    if (!MESSAGE_ID.test(id)) return null;
    const parsed = messageRow.safeParse(await readJson(fileFor(id)));
    if (!parsed.success || parsed.data.id !== id) return null;
    if (parsed.data.business_id !== businessId) {
      warn(`[radar] event=foreign_row_dropped business=${businessId}`);
      return null;
    }
    return parsed.data;
  }

  async function write(row: MessageRow) {
    if (row.business_id !== businessId) throw new Error("refusing to store another business's message");
    await writeAtomic(fileFor(row.id), JSON.stringify(messageRow.parse(row), null, 1));
  }

  async function list(): Promise<MessageRow[]> {
    const names = await readdir(messagesDir).catch(ifMissing<string[]>([]));
    const found = await Promise.all(names.filter((n) => n.endsWith(".json")).map((n) => read(n.slice(0, -5))));
    return found.filter((r): r is MessageRow => r !== null).sort((a, b) => b.receivedAt - a.receivedAt || a.id.localeCompare(b.id));
  }

  /** Over the limit, handled messages go first, oldest first. */
  async function trim() {
    const rows = await list();
    if (rows.length <= RADAR_KEEP) return;
    const done = (r: MessageRow) => (r.status === "sent" || r.status === "dismissed" || r.triage.kind === "spam" ? 0 : 1);
    const going = [...rows].sort((a, b) => done(a) - done(b) || a.receivedAt - b.receivedAt).slice(0, rows.length - RADAR_KEEP);
    for (const row of going) await rm(fileFor(row.id), { force: true });
  }

  return {
    settings,
    /** Read, change and write under one lock. */
    changeSettings(edit: (s: RadarSettings) => RadarSettings): Promise<RadarSettings> {
      return locked(async () => {
        const next = settingsRow.parse(edit(await settings()));
        const kept = { ...next, business_id: businessId, seen: next.seen.slice(-SEEN_KEPT) };
        await writeAtomic(settingsFile, JSON.stringify(kept, null, 1));
        return kept;
      });
    },

    /** Newest first. */
    list,
    get: read,

    add(message: Message, external: MessageRow["external"] = null): Promise<void> {
      return locked(async () => {
        await write({ ...message, external, business_id: businessId });
        await trim();
      });
    },

    /** Read, change and write under one lock. Null if it is gone, so nothing brings a deleted one back. */
    change(id: string, edit: (row: MessageRow) => MessageRow): Promise<MessageRow | null> {
      return locked(async () => {
        const row = await read(id);
        if (!row) return null;
        const next = messageRow.parse(edit(row));
        await write({ ...next, id: row.id, business_id: businessId });
        return next;
      });
    },

    /** False if there was nothing to delete. */
    remove(id: string): Promise<boolean> {
      return locked(async () => {
        if (!(await read(id))) return false;
        await rm(fileFor(id), { force: true });
        return true;
      });
    },

    /** Everything Reply Radar holds for this business. */
    wipe: () => locked(() => rm(dir, { recursive: true, force: true })),
  };
}

export type RadarFolder = ReturnType<typeof radarFolder>;
