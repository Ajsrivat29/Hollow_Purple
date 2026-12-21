/**
 * Where saved data lives: accounts, sign-ins, claims, sites and each business's
 * numbers.
 *
 * On a computer or a server with its own disk these are files under the data
 * folder. A serverless host (Vercel) has only a temporary disk that its copies
 * don't share, so someone signed in by one copy is a stranger to the next.
 * There the same files are rows in Postgres (Neon), one per file, named by the
 * file's path inside the data folder.
 *
 * The functions below mirror the few from node:fs/promises the stores use,
 * including the ENOENT error for something missing, so the stores don't care
 * which one they are talking to.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { randomBytes } from "node:crypto";
import * as disk from "node:fs/promises";
import path from "node:path";

import { neon, neonConfig } from "@neondatabase/serverless";

/** Runs one SQL statement with $1-style values and returns its rows. */
export type Query = (text: string, values: unknown[]) => Promise<Record<string, unknown>[]>;

export interface FileStat {
  /** Changes whenever the file does; for a folder, whenever anything in it does. */
  mtimeMs: number;
  size: number;
}

export interface FolderFile {
  name: string;
  text: string;
}

export interface Files {
  read(file: string): Promise<Buffer>;
  write(file: string, data: string | Buffer): Promise<void>;
  append(file: string, text: string): Promise<void>;
  remove(file: string, recursive: boolean): Promise<void>;
  list(dir: string): Promise<string[]>;
  readFolder(dir: string, suffix: string): Promise<FolderFile[]>;
  stat(file: string): Promise<FileStat>;
}

const missing = (file: string) => Object.assign(new Error(`ENOENT: nothing saved at ${path.basename(file)}`), { code: "ENOENT" });

/* ── on disk ── */

export const diskFiles: Files = {
  read: (file) => disk.readFile(file),
  async write(file, data) {
    await disk.mkdir(path.dirname(file), { recursive: true });
    // Written beside it and renamed, so a reader never sees half a file.
    const tmp = `${file}.${randomBytes(6).toString("hex")}.tmp`;
    try {
      await disk.writeFile(tmp, data);
      for (const pause of [15, 40, 100, 200]) {
        try {
          await disk.rename(tmp, file);
          return;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          // On Windows a reader can briefly hold the destination open.
          if (code !== "EBUSY" && !(process.platform === "win32" && (code === "EPERM" || code === "EACCES"))) throw error;
          await new Promise((resolve) => setTimeout(resolve, pause));
        }
      }
      await disk.rename(tmp, file);
    } catch (error) {
      // A failed replacement must leave the last saved file intact.
      await disk.rm(tmp, { force: true }).catch(() => undefined);
      throw error;
    }
  },
  async append(file, text) {
    await disk.mkdir(path.dirname(file), { recursive: true });
    await disk.appendFile(file, text);
  },
  remove: (file, recursive) => disk.rm(file, { force: true, recursive }),
  list: (dir) => disk.readdir(dir),
  async readFolder(dir, suffix) {
    const names = (await disk.readdir(dir)).filter((n) => n.endsWith(suffix));
    const found = await Promise.all(
      names.map(async (name) => {
        try {
          return { name, text: await disk.readFile(path.join(dir, name), "utf8") };
        } catch {
          return null; // gone since it was listed, or unreadable
        }
      }),
    );
    return found.filter((f): f is FolderFile => f !== null);
  },
  async stat(file) {
    const info = await disk.stat(file);
    return { mtimeMs: info.mtimeMs, size: info.size };
  },
};

/* ── in Postgres ── */

export const TABLE = "essex_files";

export const SCHEMA = `CREATE TABLE IF NOT EXISTS ${TABLE} (
  path text PRIMARY KEY,
  data bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
)`;

/**
 * Files under `root` kept as rows. Bytes travel as base64 so every driver reads
 * and writes them the same way.
 */
export function databaseFiles(query: Query, root: string): Files {
  let ready: Promise<unknown> | null = null;
  /** Makes the table the first time this copy of the app needs it. */
  function prepared(): Promise<unknown> {
    ready ??= query(SCHEMA, [])
      // Two copies starting at once can collide here; the second try finds the table made.
      .catch(() => query(SCHEMA, []))
      .catch((err) => {
        ready = null;
        throw err;
      });
    return ready;
  }

  async function run(text: string, values: unknown[]) {
    await prepared();
    return query(text, values);
  }

  /** The row name for a path: where it sits inside the data folder, with forward slashes. */
  function key(file: string): string {
    const inside = path.relative(root, file);
    if (inside.startsWith("..") || path.isAbsolute(inside)) throw new Error("path is outside the data folder");
    return inside.split(path.sep).join("/");
  }
  const folderKey = (dir: string) => {
    const k = key(dir);
    return k ? `${k}/` : "";
  };

  return {
    async read(file) {
      const [row] = await run(`SELECT encode(data, 'base64') AS data FROM ${TABLE} WHERE path = $1`, [key(file)]);
      if (!row) throw missing(file);
      return Buffer.from(String(row.data), "base64");
    },

    async write(file, data) {
      await run(
        `INSERT INTO ${TABLE} (path, data) VALUES ($1, decode($2, 'base64'))
         ON CONFLICT (path) DO UPDATE SET data = excluded.data, updated_at = clock_timestamp()`,
        [key(file), Buffer.from(data).toString("base64")],
      );
    },

    async append(file, text) {
      await run(
        `INSERT INTO ${TABLE} (path, data) VALUES ($1, decode($2, 'base64'))
         ON CONFLICT (path) DO UPDATE SET data = ${TABLE}.data || excluded.data, updated_at = clock_timestamp()`,
        [key(file), Buffer.from(text).toString("base64")],
      );
    },

    async remove(file, recursive) {
      if (!recursive) {
        await run(`DELETE FROM ${TABLE} WHERE path = $1`, [key(file)]);
        return;
      }
      const k = key(file);
      if (!k) throw new Error("refusing to delete the whole data folder");
      await run(`DELETE FROM ${TABLE} WHERE path = $1 OR starts_with(path, $2)`, [k, `${k}/`]);
    },

    async list(dir) {
      const prefix = folderKey(dir);
      const rows = await run(`SELECT DISTINCT split_part(substr(path, length($1::text) + 1), '/', 1) AS name FROM ${TABLE} WHERE starts_with(path, $1::text)`, [prefix]);
      if (rows.length === 0) throw missing(dir);
      return rows.map((r) => String(r.name)).sort();
    },

    async readFolder(dir, suffix) {
      const prefix = folderKey(dir);
      const rows = await run(
        `SELECT substr(path, length($1::text) + 1) AS name, encode(data, 'base64') AS data FROM ${TABLE}
         WHERE starts_with(path, $1::text) AND strpos(substr(path, length($1::text) + 1), '/') = 0`,
        [prefix],
      );
      return rows
        .map((r) => ({ name: String(r.name), text: Buffer.from(String(r.data), "base64").toString("utf8") }))
        .filter((f) => f.name.endsWith(suffix));
    },

    async stat(file) {
      const k = key(file);
      const [row] = await run(
        `SELECT count(*) AS total,
                coalesce(sum(length(data)) FILTER (WHERE path = $1::text), 0) AS size,
                max((extract(epoch FROM updated_at) * 1000000)::bigint) AS newest
         FROM ${TABLE} WHERE path = $1::text OR starts_with(path, $2::text)`,
        [k, `${k}/`],
      );
      const total = Number(row?.total ?? 0);
      if (!total) throw missing(file);
      // The count is added so that removing something changes the answer too.
      return { mtimeMs: Number(row.newest) + total, size: Number(row.size) };
    },
  };
}

/* ── which one ── */

type Environment = Record<string, string | undefined>;

/**
 * The database to use, or null for the disk. Vercel uses it as soon as the Neon
 * integration provides DATABASE_URL. Anywhere else it takes DATA_STORE=database
 * as well, so a copied connection string never points a laptop at live accounts
 * by accident.
 */
export function databaseUrl(env: Environment = process.env): string | null {
  const url = env.DATABASE_URL?.trim() || env.POSTGRES_URL?.trim();
  if (!url) return null;
  return env.VERCEL || env.DATA_STORE === "database" ? url : null;
}

const QUERY_TIMEOUT_MS = 10_000;
const RETRY_AFTER_MS = 300;

/** Neon over HTTP: no connection to keep open between requests. */
export function neonQuery(url: string, env: Environment = process.env, options: { retry?: boolean } = {}): Query {
  // Tests only: a stand-in on this machine speaking Neon's protocol. Nothing else can be pointed at.
  const standIn = env.NEON_LOCAL_ENDPOINT;
  if (standIn && /^http:\/\/127\.0\.0\.1:\d+\/sql$/.test(standIn)) neonConfig.fetchEndpoint = standIn;
  const sql = neon(url);
  const once: Query = async (text, values) =>
    (await sql.query(text, values, { fetchOptions: { cache: "no-store", signal: AbortSignal.timeout(QUERY_TIMEOUT_MS) } })) as Record<string, unknown>[];
  if (options.retry === false) return once;
  return async (text, values) => {
    try {
      return await once(text, values);
    } catch (err) {
      // A sleeping database or a dropped connection is worth one more go. Appending isn't repeated: it might have landed.
      if (text.includes("data ||")) throw err;
      await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS));
      return once(text, values);
    }
  };
}

const databases = new Map<string, Files>();

/** The data folder, as lib/server/sites/store.ts reads it. */
export const dataRoot = (env: Environment = process.env) => path.resolve(env.SITES_DATA_DIR?.trim() || path.join(process.cwd(), "data", "sites"));

/** Where this path is kept. Anything outside the data folder is always on disk. */
function filesFor(file: string): Files {
  const url = databaseUrl();
  if (!url) return diskFiles;
  const root = dataRoot(process.env);
  const inside = path.relative(root, path.resolve(file));
  if (inside.startsWith("..") || path.isAbsolute(inside)) return diskFiles;
  let found = databases.get(root);
  if (!found) {
    found = databaseFiles(neonQuery(url), root);
    databases.set(root, found);
  }
  return found;
}

/* ── what the stores call ── */

/**
 * For `.catch()`: a missing file gives `fallback`. Anything else is passed on,
 * because a store that can't be reached must never look like an empty one: that
 * could sign an owner out or overwrite what they saved.
 */
export function ifMissing<T>(fallback: T): (err: unknown) => T {
  return (err) => {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return fallback;
    throw err;
  };
}

/** A saved JSON file, or null when it is missing or damaged. */
export async function readSavedJson(file: string): Promise<unknown> {
  const text = await readFile(file, "utf8").catch(ifMissing(null));
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function readFile(file: string): Promise<Buffer>;
export function readFile(file: string, encoding: "utf8"): Promise<string>;
export async function readFile(file: string, encoding?: "utf8"): Promise<Buffer | string> {
  const data = await filesFor(file).read(path.resolve(file));
  return encoding ? data.toString(encoding) : data;
}

/** Saves a whole file at once: a reader sees the old one or the new one. */
export const writeAtomic = (file: string, data: string | Buffer) => filesFor(file).write(path.resolve(file), data);

export const appendFile = (file: string, text: string) => filesFor(file).append(path.resolve(file), text);

export const rm = (file: string, options: { force: true; recursive?: boolean }) => filesFor(file).remove(path.resolve(file), options.recursive ?? false);

export const readdir = (dir: string) => filesFor(dir).list(path.resolve(dir));

/** Every file directly in a folder whose name ends in `suffix`, read in one go. A missing folder is empty. */
export const readFolder = (dir: string, suffix = ".json") =>
  filesFor(dir)
    .readFolder(path.resolve(dir), suffix)
    .catch(ifMissing<FolderFile[]>([]));

export const stat = (file: string) => filesFor(file).stat(path.resolve(file));
