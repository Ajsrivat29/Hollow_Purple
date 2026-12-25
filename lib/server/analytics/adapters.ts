/**
 * One adapter per source. Each returns normalized rows for a business and says
 * where they came from:
 *
 *   source        real implementation                              demo businesses
 *   foot_traffic  the owner's CSV (door counter, check-in app)     generator
 *   pos           the owner's CSV (register export), else orders   generator + real orders
 *                 and paid invoices recorded in the workspace
 *   reviews       the owner's CSV                                  generator
 *   web           events recorded on the listing and website      generator + real events
 *   promotions    listing views + redemptions the owner logs       generator + real events
 *
 * A Google Business Profile adapter is not included: that API needs Google's
 * approval for each project, so reviews come from a CSV until then.
 */
import { SOURCE_IDS, UPLOAD_SOURCES, type DataOrigin, type SourceId, type SourceStatus, type UploadSource } from "../../analytics/types.ts";
import { DEMO_SPECS, demoRows } from "./demo.ts";
import type { MetricRow } from "./rows.ts";
import type { Profile, Tenant } from "./store.ts";
import { addDays, instantOf, localTime, shortDay } from "./time.ts";

export interface Loaded {
  origin: DataOrigin;
  rows: MetricRow[];
  /** When the owner's CSV was uploaded. */
  importedAt?: string;
}

export type Sources = Record<SourceId, Loaded>;

const isUpload = (source: SourceId): source is UploadSource => (UPLOAD_SOURCES as readonly string[]).includes(source);

/** Rows for one business and source between two New Jersey days, never from the future. */
export async function loadSource(
  tenant: Tenant,
  profile: Profile | null,
  source: SourceId,
  window: { from: string; to: string; now: number },
  events?: MetricRow[],
): Promise<Loaded> {
  const start = instantOf(window.from, 0);
  const end = Math.min(window.now, instantOf(addDays(window.to, 1), 0) - 1);
  const inWindow = (rows: MetricRow[]) => rows.filter((r) => r.source === source && r.ts >= start && r.ts <= end);
  const spec = profile?.demo ? DEMO_SPECS[profile.demo.key] : undefined;
  const generated = () =>
    inWindow(demoRows({ businessId: tenant.id, spec: spec!, source, ...window, promotions: profile!.demo!.promotions }));

  if (isUpload(source)) {
    const upload = await tenant.upload(source);
    if (upload) return { origin: "upload", rows: inWindow(upload.rows), importedAt: upload.importedAt };
    // A register export already includes what was sold online, so the two are never added together.
    const recorded = source === "pos" ? await tenant.recordedSales() : [];
    if (spec) return { origin: "demo", rows: [...generated(), ...inWindow(recorded)] };
    return recorded.length ? { origin: "live", rows: inWindow(recorded) } : { origin: "none", rows: [] };
  }
  const live = inWindow(events ?? (await tenant.events()));
  return spec ? { origin: "demo", rows: [...generated(), ...live] } : { origin: "live", rows: live };
}

export async function loadSources(tenant: Tenant, profile: Profile | null, window: { from: string; to: string; now: number }): Promise<Sources> {
  const events = await tenant.events();
  const loaded = await Promise.all(SOURCE_IDS.map((source) => loadSource(tenant, profile, source, window, events)));
  return Object.fromEntries(SOURCE_IDS.map((source, i) => [source, loaded[i]])) as Sources;
}

const LABELS: Record<SourceId, string> = {
  foot_traffic: "Foot traffic",
  pos: "Sales",
  reviews: "Reviews",
  web: "Listing and website",
  promotions: "Promotions",
};

const CONNECT: Record<UploadSource, string> = {
  foot_traffic: "Upload a CSV from your door counter or check-in app to see your busy and quiet times.",
  pos: "Take orders or mark invoices paid here, or upload a CSV export from your register, to see revenue.",
  reviews: "Upload a CSV of your reviews. A direct Google Business Profile connection isn’t available yet, because Google has to approve it.",
};

export function sourceStatuses(sources: Sources): SourceStatus[] {
  return SOURCE_IDS.map((id) => {
    const { origin, importedAt } = sources[id];
    let detail: string;
    if (origin === "demo") detail = id === "web" || id === "promotions" || id === "pos" ? "Demo data, plus anything really recorded." : "Demo data, made up for this preview.";
    else if (origin === "upload") detail = `From your CSV, uploaded ${shortDay(localTime(Date.parse(importedAt!)).day)}.`;
    else if (origin === "live" && id === "pos") detail = "Orders and paid invoices recorded here.";
    else if (origin === "live") detail = id === "web" ? "Counted automatically on your Essex Local listing and website." : "Views are counted automatically. Log redemptions as they happen.";
    else detail = CONNECT[id as UploadSource];
    return { id, label: LABELS[id], origin, detail, canUpload: isUpload(id) };
  });
}
