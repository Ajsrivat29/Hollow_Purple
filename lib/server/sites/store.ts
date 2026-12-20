/**
 * File-backed store for site records, drafts, published HTML and uploads.
 *
 *   <dir>/records/<businessId>.json   SiteRecord
 *   <dir>/drafts/<businessId>.json    SiteDraft (facts + copy)
 *   <dir>/html/<slug>.html            the published or draft page
 *   <dir>/assets/<businessId>/<id>    uploaded photos
 *
 * Each write replaces a whole file at once and read-modify-write goes through a
 * per-business lock. One record write is therefore one transaction: fields set
 * together are saved together or not at all. On a serverless host the same files
 * are rows in a database (lib/server/storage/files.ts); the lock then covers one
 * copy of the app, so two copies changing one record at the same instant keep
 * the later change.
 *
 * Not marked "server-only" so unit tests can import it, but it must never be
 * imported from client components.
 */
import { createHash } from "node:crypto";
import path from "node:path";

import {
  businessIdSchema,
  canTransition,
  emptySiteRecord,
  siteDraftSchema,
  siteRecordSchema,
  slugSchema,
  type SiteDraft,
  type SiteRecord,
  type WebsiteStatus,
} from "../../sites/schemas.ts";
import { ifMissing, readFile, readFolder, rm, stat, writeAtomic } from "../storage/files.ts";

export { writeAtomic };

/** Where claims, sites and account data live. */
export const sitesDir = (configured?: string) => configured ?? path.join(process.cwd(), "data", "sites");

export type SiteStoreErrorCode = "BAD_ID" | "BAD_TRANSITION" | "SLUG_TAKEN" | "NOT_FOUND" | "INVALID";

export class SiteStoreError extends Error {
  code: SiteStoreErrorCode;
  constructor(code: SiteStoreErrorCode, message: string) {
    super(message);
    this.name = "SiteStoreError";
    this.code = code;
  }
}

export const ASSET_EXTENSIONS = ["jpg", "png", "webp"] as const;
export type AssetExtension = (typeof ASSET_EXTENSIONS)[number];

async function readJson(file: string): Promise<unknown | null> {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/** For `.catch()`: a damaged file reads as no file. A store that can't be reached is still an error. */
function damaged(err: unknown): null {
  if (err instanceof SyntaxError) return null;
  throw err;
}

function checkId(businessId: string): string {
  const parsed = businessIdSchema.safeParse(businessId);
  if (!parsed.success) throw new SiteStoreError("BAD_ID", "invalid business id");
  return parsed.data;
}

export function createSiteStore(dir: string) {
  const recordsDir = path.join(dir, "records");
  const draftsDir = path.join(dir, "drafts");
  const htmlDir = path.join(dir, "html");
  const assetsDir = path.join(dir, "assets");

  const locks = new Map<string, Promise<unknown>>();
  /** Runs `fn` after any earlier work for the same key has finished. */
  function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = locks.get(key) ?? Promise.resolve();
    const next = previous.then(fn, fn);
    const tail = next.catch(() => undefined);
    locks.set(key, tail);
    tail.then(() => {
      if (locks.get(key) === tail) locks.delete(key);
    });
    return next;
  }

  /* In-memory index of records, rebuilt when the records folder changes. */
  let index = new Map<string, SiteRecord>();
  let slugs = new Map<string, string>();
  let indexedAt = -1;

  async function ensureIndex() {
    let mtime = 0;
    try {
      mtime = (await stat(recordsDir)).mtimeMs;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      index = new Map();
      slugs = new Map();
      indexedAt = 0;
      return;
    }
    if (mtime === indexedAt) return;
    const next = new Map<string, SiteRecord>();
    const nextSlugs = new Map<string, string>();
    for (const file of await readFolder(recordsDir)) {
      let value: unknown = null;
      try {
        value = JSON.parse(file.text);
      } catch {
        /* falls through to the check below */
      }
      const parsed = siteRecordSchema.safeParse(value);
      if (!parsed.success) continue; // a damaged file never takes the site down
      next.set(parsed.data.businessId, parsed.data);
      if (parsed.data.siteSlug) nextSlugs.set(parsed.data.siteSlug, parsed.data.businessId);
    }
    index = next;
    slugs = nextSlugs;
    indexedAt = mtime;
  }

  const recordPath = (id: string) => path.join(recordsDir, `${id}.json`);
  const draftPath = (id: string) => path.join(draftsDir, `${id}.json`);
  /** The draft as it was before the last change, for Undo. A separate folder, so nothing that lists drafts sees it. */
  const previousPath = (id: string) => path.join(dir, "drafts-previous", `${id}.json`);

  /** A live page is "published"; otherwise a draft the claimant saved, or an unclaimed public one, is "draft". */
  async function websiteStatusOf(record: SiteRecord): Promise<WebsiteStatus> {
    if (record.siteStatus === "published") return "published";
    if (record.siteStatus === "draft") return "draft";
    if (!record.claimedBy) return "none";
    return (await stat(draftPath(record.businessId)).then(() => true, ifMissing(false))) ? "draft" : "none";
  }

  async function putRecord(record: SiteRecord) {
    const clean = siteRecordSchema.parse(record);
    clean.websiteStatus = await websiteStatusOf(clean);
    if (clean.siteSlug) {
      await ensureIndex();
      const owner = slugs.get(clean.siteSlug);
      if (owner && owner !== clean.businessId) throw new SiteStoreError("SLUG_TAKEN", "that web address is already used");
    }
    await writeAtomic(recordPath(clean.businessId), JSON.stringify(clean, null, 2));
    indexedAt = -1; // force a refresh on the next read
    return clean;
  }

  /** Read-modify-write of one record under its lock. */
  function update(businessId: string, change: (current: SiteRecord) => SiteRecord): Promise<SiteRecord> {
    const id = checkId(businessId);
    return withLock(id, async () => {
      await ensureIndex();
      const current = index.get(id) ?? emptySiteRecord(id);
      const next = change(structuredClone(current));
      if (next.businessId !== id) throw new SiteStoreError("INVALID", "business id cannot change");
      if (!canTransition(current.siteStatus, next.siteStatus)) {
        throw new SiteStoreError("BAD_TRANSITION", `cannot go from ${current.siteStatus} to ${next.siteStatus}`);
      }
      return putRecord({ ...next, updatedAt: new Date().toISOString() });
    });
  }

  /** Saving or removing a draft can change what website the business has. */
  async function refreshWebsiteStatus(id: string) {
    await ensureIndex();
    if (index.has(id)) await update(id, (r) => r);
  }

  return {
    dir,
    /** Runs `fn` after any earlier work under the same key, for changes that span several records. */
    serialize: <T>(key: string, fn: () => Promise<T>) => withLock(`serial:${key}`, fn),

    /** The record, or null if this business has no site. */
    async get(businessId: string): Promise<SiteRecord | null> {
      const id = checkId(businessId);
      await ensureIndex();
      return index.get(id) ?? null;
    },

    /** Records for many businesses at once (used to mark search results). */
    async getMany(ids: string[]): Promise<Map<string, SiteRecord>> {
      await ensureIndex();
      const out = new Map<string, SiteRecord>();
      for (const id of ids) {
        const record = index.get(id);
        if (record) out.set(id, record);
      }
      return out;
    },

    async getBySlug(slug: string): Promise<SiteRecord | null> {
      if (!slugSchema.safeParse(slug).success) return null;
      await ensureIndex();
      const id = slugs.get(slug);
      return id ? (index.get(id) ?? null) : null;
    },

    async list(): Promise<SiteRecord[]> {
      await ensureIndex();
      return [...index.values()];
    },

    /**
     * Read-modify-write under a lock. `change` gets the current record (or a
     * fresh "none" one) and returns the new one. Illegal status moves throw.
     */
    update,

    /** True when no business uses this slug yet. */
    async slugIsFree(slug: string): Promise<boolean> {
      await ensureIndex();
      return !slugs.has(slug);
    },

    /* ── drafts (facts + copy the owner is editing) ── */
    async getDraft(businessId: string): Promise<SiteDraft | null> {
      const id = checkId(businessId);
      const raw = await readJson(draftPath(id)).catch(damaged);
      if (raw === null) return null;
      const parsed = siteDraftSchema.safeParse(raw);
      return parsed.success ? parsed.data : null;
    },

    async putDraft(businessId: string, draft: SiteDraft): Promise<void> {
      const id = checkId(businessId);
      const clean = siteDraftSchema.parse(draft);
      await withLock(`draft:${id}`, () => writeAtomic(draftPath(id), JSON.stringify(clean, null, 2)));
      await refreshWebsiteStatus(id);
    },

    async getPreviousDraft(businessId: string): Promise<SiteDraft | null> {
      const raw = await readJson(previousPath(checkId(businessId))).catch(damaged);
      const parsed = raw === null ? null : siteDraftSchema.safeParse(raw);
      return parsed?.success ? parsed.data : null;
    },

    async putPreviousDraft(businessId: string, draft: SiteDraft | null): Promise<void> {
      const id = checkId(businessId);
      await withLock(`draft-previous:${id}`, () =>
        draft ? writeAtomic(previousPath(id), JSON.stringify(siteDraftSchema.parse(draft), null, 2)) : rm(previousPath(id), { force: true }),
      );
    },

    async removeDraft(businessId: string): Promise<void> {
      const id = checkId(businessId);
      await withLock(`draft:${id}`, () => rm(draftPath(id), { force: true }));
      await refreshWebsiteStatus(id);
    },

    /* ── rendered pages ── */
    /** Saves the page and returns its path relative to the store folder. */
    async putHtml(slug: string, html: string): Promise<string> {
      if (!slugSchema.safeParse(slug).success) throw new SiteStoreError("INVALID", "invalid slug");
      await writeAtomic(path.join(htmlDir, `${slug}.html`), html);
      return `html/${slug}.html`;
    },

    async getHtml(slug: string): Promise<string | null> {
      if (!slugSchema.safeParse(slug).success) return null;
      try {
        return await readFile(path.join(htmlDir, `${slug}.html`), "utf8");
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw err;
      }
    },

    async removeHtml(slug: string): Promise<void> {
      if (!slugSchema.safeParse(slug).success) return;
      await rm(path.join(htmlDir, `${slug}.html`), { force: true });
    },

    /* ── uploaded photos ── */
    /** Stores bytes under a content hash and returns the photo id ("<hash>.<ext>"). */
    async putAsset(businessId: string, bytes: Buffer, ext: AssetExtension): Promise<string> {
      const id = checkId(businessId);
      const name = `${createHash("sha256").update(bytes).digest("hex").slice(0, 32)}.${ext}`;
      await writeAtomic(path.join(assetsDir, id, name), bytes);
      return name;
    },

    async removeAssets(businessId: string): Promise<void> {
      await rm(path.join(assetsDir, checkId(businessId)), { recursive: true, force: true });
    },

    async getAsset(businessId: string, name: string): Promise<Buffer | null> {
      const id = checkId(businessId);
      if (!/^[a-f0-9]{16,64}\.(jpg|png|webp)$/.test(name)) return null;
      try {
        return await readFile(path.join(assetsDir, id, name));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw err;
      }
    },
  };
}

export type SiteStore = ReturnType<typeof createSiteStore>;

const GLOBAL_KEY = "__essexLocalSiteStores";

/** One store per folder for the life of the server process. */
export function getSiteStore(dir: string): SiteStore {
  const g = globalThis as unknown as Record<string, Map<string, SiteStore> | undefined>;
  const stores = (g[GLOBAL_KEY] ??= new Map());
  let store = stores.get(dir);
  if (!store) {
    store = createSiteStore(dir);
    stores.set(dir, store);
  }
  return store;
}
