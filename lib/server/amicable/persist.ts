/**
 * Where Amicable's data for a business is kept: one snapshot, plus its uploaded
 * documents, inside that business's own analytics folder. It goes through the
 * same storage as everything else (disk, or database rows on a serverless host),
 * and releasing a claim deletes it with the rest of the folder.
 *
 * Amicable itself works on a SQLite file. That file is only a cache: before a
 * request the business's rows are brought up to date from the snapshot, and
 * after one that changed something the snapshot is written again.
 */
import { mkdir, readFile as readDisk, stat as statDisk, writeFile } from "node:fs/promises";
import path from "node:path";

import { tx, type DB } from "../../../amicable-embedded/server/db";
import { ifMissing, readFile, readSavedJson, readdir, rm, stat, writeAtomic } from "../storage/files.ts";

type Row = Record<string, unknown>;

interface Snapshot {
  v: 1;
  businessId: string;
  tables: Record<string, Row[]>;
}

/** Sign-ins are Essex Local's job, so who's who is never saved: it is set afresh from the session. */
const NOT_SAVED = new Set(["users", "sessions", "oauth_accounts", "password_resets", "login_failures", "user_state", "memberships"]);

export function createPersistence(deps: {
  db: DB;
  /** The analytics folder: one folder per business. */
  analyticsDir: string;
  /** Where Amicable keeps uploaded files while working on them. */
  uploadsDir: string;
  /** Called after a business's rows are replaced, so cached services are rebuilt. */
  onReplaced: (amicableId: string) => void;
}) {
  const { db, analyticsDir, uploadsDir } = deps;

  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid").all() as { name: string }[])
    .map(({ name }) => {
      const info = db.prepare(`PRAGMA table_info(${name})`).all() as { name: string; type: string; pk: number }[];
      return {
        name,
        columns: info.map((c) => c.name),
        /** Numbered by SQLite itself, so the number isn't carried over. */
        numbered: info.some((c) => c.name === "id" && c.pk === 1 && /^integer$/i.test(c.type)),
      };
    })
    .filter((t) => !NOT_SAVED.has(t.name));

  const folder = (businessId: string) => path.join(analyticsDir, businessId, "amicable");
  const stateFile = (businessId: string) => path.join(folder(businessId), "state.json");

  /** What this copy of the app last read or wrote for each business. */
  const seen = new Map<string, string>();
  const locks = new Map<string, Promise<unknown>>();
  function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const next = (locks.get(key) ?? Promise.resolve()).then(fn, fn);
    locks.set(key, next.catch(() => undefined));
    return next;
  }

  const stamp = (businessId: string) =>
    stat(stateFile(businessId))
      .then((s) => `${s.mtimeMs}:${s.size}`)
      .catch(ifMissing(null));

  function rowsOf(table: (typeof tables)[number], amicableId: string): Row[] | null {
    if (table.name === "businesses") return db.prepare("SELECT * FROM businesses WHERE id = ?").all(amicableId) as Row[];
    if (table.columns.includes("business_id")) return db.prepare(`SELECT * FROM ${table.name} WHERE business_id = ?`).all(amicableId) as Row[];
    if (table.columns.includes("order_id")) {
      return db.prepare(`SELECT * FROM ${table.name} WHERE order_id IN (SELECT id FROM orders WHERE business_id = ?)`).all(amicableId) as Row[];
    }
    return null;
  }

  /** Put the saved rows in place of whatever this copy holds. `owner` adds the person they belong to first. */
  function restore(snapshot: Snapshot, amicableId: string, owner: () => void): void {
    tx(db, () => {
      // Removing the business removes everything it owns (ON DELETE CASCADE), then it's rebuilt.
      db.prepare("DELETE FROM businesses WHERE id = ?").run(amicableId);
      for (const table of tables) {
        const rows = snapshot.tables[table.name];
        if (!rows?.length) continue;
        const columns = Object.keys(rows[0]).filter((c) => table.columns.includes(c) && !(table.numbered && c === "id"));
        const insert = db.prepare(`INSERT OR IGNORE INTO ${table.name} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`);
        for (const row of rows) insert.run(...(columns.map((c) => row[c] ?? null) as never[]));
        // The owner must exist before anything that refers to them, and after the business.
        if (table.name === "businesses") owner();
      }
    });
    deps.onReplaced(amicableId);
  }

  /** Uploaded files named by the documents of this business. */
  const storedNames = (amicableId: string) =>
    (db.prepare("SELECT stored_name FROM documents WHERE business_id = ? AND stored_name IS NOT NULL").all(amicableId) as { stored_name: string }[])
      .map((r) => r.stored_name)
      .filter((n) => path.basename(n) === n);

  async function bringFiles(businessId: string, amicableId: string): Promise<void> {
    const local = path.join(uploadsDir, amicableId);
    for (const name of storedNames(amicableId)) {
      const target = path.join(local, name);
      if (await statDisk(target).then(() => true, () => false)) continue;
      const data = await readFile(path.join(folder(businessId), "uploads", name)).catch(ifMissing(null));
      if (!data) continue;
      await mkdir(local, { recursive: true });
      await writeFile(target, data);
    }
  }

  async function saveFiles(businessId: string, amicableId: string): Promise<void> {
    const kept = new Set(storedNames(amicableId));
    const remote = path.join(folder(businessId), "uploads");
    const already = new Set(await readdir(remote).catch(ifMissing<string[]>([])));
    for (const name of kept) {
      if (already.has(name)) continue;
      const data = await readDisk(path.join(uploadsDir, amicableId, name)).catch(() => null);
      if (data) await writeAtomic(path.join(remote, name), data);
    }
    for (const name of already) if (!kept.has(name)) await rm(path.join(remote, name), { force: true });
  }

  return {
    /**
     * Brings this copy up to date. "absent" means nothing is saved for the
     * business (new, or its claim was released): anything cached is dropped.
     */
    load(businessId: string, amicableId: string, owner: () => void): Promise<"ready" | "absent"> {
      return withLock(businessId, async () => {
        const now = await stamp(businessId);
        if (now === null) {
          db.prepare("DELETE FROM businesses WHERE id = ?").run(amicableId);
          seen.delete(businessId);
          deps.onReplaced(amicableId);
          return "absent";
        }
        const cached = db.prepare("SELECT 1 FROM businesses WHERE id = ?").get(amicableId);
        if (cached && seen.get(businessId) === now) return "ready";
        const saved = (await readSavedJson(stateFile(businessId))) as Snapshot | null;
        // Never treat an unreadable snapshot as an empty one: that would overwrite it with nothing.
        if (saved?.v !== 1 || saved.businessId !== businessId) throw new Error("the saved business data couldn't be read");
        restore(saved, amicableId, owner);
        await bringFiles(businessId, amicableId);
        seen.set(businessId, now);
        return "ready";
      });
    },

    save(businessId: string, amicableId: string): Promise<void> {
      return withLock(businessId, async () => {
        const snapshot: Snapshot = { v: 1, businessId, tables: {} };
        for (const table of tables) {
          const rows = rowsOf(table, amicableId);
          if (rows) snapshot.tables[table.name] = rows;
        }
        if (!snapshot.tables.businesses?.length) return;
        await saveFiles(businessId, amicableId);
        await writeAtomic(stateFile(businessId), JSON.stringify(snapshot));
        const now = await stamp(businessId);
        if (now !== null) seen.set(businessId, now);
      });
    },
  };
}

export type Persistence = ReturnType<typeof createPersistence>;
