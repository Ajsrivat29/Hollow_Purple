/**
 * Analytics files, one folder per business:
 *
 *   <dir>/<businessId>/profile.json        who the data belongs to
 *   <dir>/<businessId>/events.jsonl        live events, one row per line
 *   <dir>/<businessId>/upload-<source>.json  rows from the owner's CSV
 *   <dir>/<businessId>/ai/<day>.json       that day's recommendations
 *   <dir>/<businessId>/themes.json         tags read from reviews (lib/server/themes/)
 *   <dir>/<businessId>/voice/<id>.json     Voice Inbox notes (lib/server/voice/store.ts)
 *   <dir>/<businessId>/radar/              Reply Radar messages and settings (lib/server/radar/store.ts)
 *
 * Tenant scoping lives here. There is no way to read rows except through
 * `tenant(businessId)`, and every row read or written must carry that same
 * business_id: a row that doesn't is dropped on the way out and refused on the
 * way in, even if it somehow ends up in the folder. (Where the files are kept as
 * database rows, they are still only reached through here.)
 */
import path from "node:path";

import { z } from "zod";

import type { UploadSource } from "../../analytics/types.ts";
import { businessIdSchema } from "../../sites/schemas.ts";
import { appendFile, ifMissing, readFile, readSavedJson, readdir, rm, stat, writeAtomic } from "../storage/files.ts";
import { radarFolder } from "../radar/store.ts";
import { voiceFolder } from "../voice/store.ts";
import { metricRowSchema, type MetricRow } from "./rows.ts";

export const GROUPS = ["food", "beauty", "shops", "health", "services"] as const;
export type Group = (typeof GROUPS)[number];
export const GROUP_LABELS: Record<Group, string> = {
  food: "food and drink businesses",
  beauty: "salons and barbers",
  shops: "shops",
  health: "health businesses",
  services: "local services",
};

const demoPromoSchema = z.object({
  id: z.string(),
  startDay: z.string(),
  endDay: z.string(),
  viewsPerDay: z.number(),
  rate: z.number(),
  revenue: z.number(),
});

const profileSchema = z.object({
  v: z.literal(1),
  businessId: businessIdSchema,
  name: z.string().max(120),
  /** What kind of business it is, for local averages. Null until known. */
  group: z.enum(GROUPS).nullable(),
  /** Fingerprint of the owner this data belongs to. Null for demo peers, which nobody owns. */
  owner: z.string().nullable(),
  /** Present only on seeded demo businesses: which generator to run. */
  demo: z.object({ key: z.string(), promotions: z.array(demoPromoSchema) }).nullable(),
});

export type Profile = z.infer<typeof profileSchema>;
export type DemoPromo = z.infer<typeof demoPromoSchema>;

const saleSchema = z.object({
  status: z.string(),
  total_cents: z.number().nullish(),
  created_at: z.number().nullish(),
  paid_at: z.number().nullish(),
  customer_id: z.string().nullish(),
});
/** The parts of the workspace snapshot (lib/server/amicable/persist.ts) that count as sales. */
const workspaceSchema = z.object({ businessId: z.string(), tables: z.object({ orders: z.array(saleSchema).optional(), invoices: z.array(saleSchema).optional() }) });

const uploadSchema = z.object({ importedAt: z.string(), rows: z.array(z.unknown()) });

/** Live events stop growing here; the oldest half is then dropped. */
const MAX_EVENT_BYTES = 6_000_000;

export function createAnalyticsStore(dir: string, warn: (line: string) => void = (line) => console.warn(line)) {
  const locks = new Map<string, Promise<unknown>>();
  function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const next = (locks.get(key) ?? Promise.resolve()).then(fn, fn);
    locks.set(key, next.catch(() => undefined));
    return next;
  }

  const readJson = readSavedJson; // missing or damaged: treated as nothing there

  function tenant(businessId: string) {
    const id = businessIdSchema.parse(businessId);
    const root = path.join(dir, id);
    const eventsFile = path.join(root, "events.jsonl");
    const uploadFile = (source: UploadSource) => path.join(root, `upload-${source}.json`);
    const insightsFile = (day: string) => path.join(root, "ai", `${z.iso.date().parse(day)}.json`);

    /** Keeps only well formed rows that belong to this business. */
    function own(values: unknown[]): MetricRow[] {
      const out: MetricRow[] = [];
      let foreign = 0;
      for (const value of values) {
        const row = metricRowSchema.safeParse(value);
        if (!row.success) continue;
        if (row.data.business_id !== id) foreign++;
        else out.push(row.data);
      }
      if (foreign) warn(`[analytics] event=foreign_rows_dropped business=${id} count=${foreign}`);
      return out;
    }

    function assertOwn(rows: MetricRow[]) {
      if (rows.some((row) => row.business_id !== id)) throw new Error("refusing to store another business's rows");
    }

    return {
      id,

      /** What the owner said into Voice Inbox, and what came of it. */
      voice: voiceFolder(root, id, withLock, warn),

      /** Messages that came in, and the replies drafted for them. */
      radar: radarFolder(root, id, withLock, warn),

      async profile(): Promise<Profile | null> {
        const parsed = profileSchema.safeParse(await readJson(path.join(root, "profile.json")));
        return parsed.success && parsed.data.businessId === id ? parsed.data : null;
      },

      async saveProfile(profile: Omit<Profile, "v" | "businessId">): Promise<Profile> {
        const next = profileSchema.parse({ ...profile, v: 1, businessId: id });
        await writeAtomic(path.join(root, "profile.json"), JSON.stringify(next, null, 1));
        return next;
      },

      async events(): Promise<MetricRow[]> {
        const text = await readFile(eventsFile, "utf8").catch(ifMissing(""));
        const values: unknown[] = [];
        for (const line of text.split("\n")) {
          if (!line) continue;
          try {
            values.push(JSON.parse(line));
          } catch {
            /* a half-written line is skipped */
          }
        }
        return own(values);
      },

      async append(rows: MetricRow[]): Promise<void> {
        assertOwn(rows);
        if (rows.length === 0) return;
        return withLock(id, async () => {
          const size = (await stat(eventsFile).catch(ifMissing(null)))?.size ?? 0;
          if (size > MAX_EVENT_BYTES) {
            const lines = (await readFile(eventsFile, "utf8")).split("\n").filter(Boolean);
            await writeAtomic(eventsFile, `${lines.slice(Math.floor(lines.length / 2)).join("\n")}\n`);
          }
          await appendFile(eventsFile, rows.map((row) => `${JSON.stringify(metricRowSchema.parse(row))}\n`).join(""));
        });
      },

      /** Sales recorded in the workspace itself: orders that weren't cancelled, and paid invoices and receipts. */
      async recordedSales(): Promise<MetricRow[]> {
        const saved = workspaceSchema.safeParse(await readJson(path.join(root, "amicable", "state.json")));
        if (!saved.success || saved.data.businessId !== id) return [];
        const { orders = [], invoices = [] } = saved.data.tables;
        const sales = [
          ...orders.filter((o) => o.status !== "cancelled").map((o) => ({ ts: o.created_at, cents: o.total_cents, who: o.customer_id })),
          ...invoices.filter((i) => i.status === "paid").map((i) => ({ ts: i.paid_at, cents: i.total_cents, who: i.customer_id })),
        ];
        return own(sales.map((s) => ({ business_id: id, ts: s.ts, source: "pos", metric: "sale", value: (s.cents ?? NaN) / 100, origin: "live", who: s.who ?? undefined })));
      },

      async upload(source: UploadSource): Promise<{ importedAt: string; rows: MetricRow[] } | null> {
        const parsed = uploadSchema.safeParse(await readJson(uploadFile(source)));
        return parsed.success ? { importedAt: parsed.data.importedAt, rows: own(parsed.data.rows) } : null;
      },

      /** Replaces whatever was uploaded for this source before. */
      async saveUpload(source: UploadSource, rows: MetricRow[], importedAt: string): Promise<void> {
        assertOwn(rows);
        await writeAtomic(uploadFile(source), JSON.stringify({ importedAt, rows }));
      },

      removeUpload: (source: UploadSource) => rm(uploadFile(source), { force: true }),

      insights: (day: string) => readJson(insightsFile(day)),
      saveInsights: (day: string, value: unknown) => writeAtomic(insightsFile(day), JSON.stringify(value, null, 1)),
      clearInsights: () => rm(path.join(root, "ai"), { recursive: true, force: true }),

      /** "What customers keep saying": the tags read from each review, and the fix. */
      themes: () => readJson(path.join(root, "themes.json")),
      saveThemes: (value: unknown) => writeAtomic(path.join(root, "themes.json"), JSON.stringify(value)),
      clearThemes: () => rm(path.join(root, "themes.json"), { force: true }),

      /** The owner assistants' latest results, one file each. */
      assist: (feature: string) => readJson(path.join(root, "assist", `${z.enum(["brief", "quiet", "swap", "proof"]).parse(feature)}.json`)),
      saveAssist: (feature: string, value: unknown) =>
        writeAtomic(path.join(root, "assist", `${z.enum(["brief", "quiet", "swap", "proof"]).parse(feature)}.json`), JSON.stringify(value, null, 1)),
    };
  }

  async function remove(businessId: string) {
    await rm(path.join(dir, businessIdSchema.parse(businessId)), { recursive: true, force: true });
  }

  return {
    tenant,
    /**
     * Data belongs to one claim. Returns the business's profile for this owner,
     * first deleting anything held for somebody else (or for nobody known), so a
     * new claimant can never read the previous one's numbers.
     */
    claim(businessId: string, owner: string): Promise<Profile> {
      return withLock(`claim:${businessId}`, async () => {
        const profile = await tenant(businessId).profile();
        if (profile?.owner === owner) return profile;
        await remove(businessId);
        return tenant(businessId).saveProfile({ name: "", group: null, owner, demo: null });
      });
    },
    /** The same owner moved to a new email: their data moves with them. */
    reassign(businessId: string, from: string, to: string): Promise<void> {
      return withLock(`claim:${businessId}`, async () => {
        const profile = await tenant(businessId).profile();
        if (profile?.owner === from) await tenant(businessId).saveProfile({ ...profile, owner: to });
      });
    },
    /** Every business with a profile. Used only to build anonymous local averages. */
    async profiles(): Promise<Profile[]> {
      const names = await readdir(dir).catch(ifMissing<string[]>([]));
      const found = await Promise.all(names.filter((n) => businessIdSchema.safeParse(n).success).map((n) => tenant(n).profile()));
      return found.filter((p): p is Profile => p !== null);
    },
    /** Deletes everything held about a business. */
    remove,
  };
}

export type AnalyticsStore = ReturnType<typeof createAnalyticsStore>;
export type Tenant = ReturnType<AnalyticsStore["tenant"]>;
