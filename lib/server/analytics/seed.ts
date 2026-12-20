/**
 * Demo owners for showing Owner Analytics on a laptop: three invented owners
 * with invented businesses (never real listings), plus a few ownerless peers so
 * a local average has something to average. Used by `npm run analytics:seed`
 * and by the browser tests.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { createHash } from "node:crypto";

import type { Promotion } from "../../sites/schemas.ts";
import { releaseClaim } from "../account/claims.ts";
import type { Insights } from "../account/insights.ts";
import { endOfDayInNewJersey } from "../account/promotions.ts";
import { createOtpService, normalizeContact } from "../sites/otp.ts";
import type { SiteStore } from "../sites/store.ts";
import { DEMO_PEERS, DEMO_SPECS } from "./demo.ts";
import type { AnalyticsStore, DemoPromo } from "./store.ts";
import { addDays, todayIn } from "./time.ts";

export const DEMO_OWNERS = [
  { name: "Maria", email: "maria.demo@example.com", businesses: ["demo-liv-bakery", "demo-mil-cafe"] },
  { name: "Sam", email: "sam.demo@example.com", businesses: ["demo-liv-salon"] },
  { name: "Priya", email: "priya.demo@example.com", businesses: ["demo-liv-apothecary"] },
] as const;

interface DealSeed {
  key: string;
  title: string;
  description: string;
  code?: string;
  /** Days from today. */
  start: number;
  end: number;
  viewsPerDay: number;
  rate: number;
  revenue: number;
}

const DEALS: Record<string, DealSeed[]> = {
  "demo-liv-bakery": [
    { key: "bun", title: "Free bun with any coffee", description: "Weekday mornings, while they last.", code: "MORNINGBUN", start: -35, end: 20, viewsPerDay: 14, rate: 0.11, revenue: 9 },
    { key: "bread", title: "Evening bread bag", description: "Day-old loaves at a special price late in the day.", start: -25, end: 10, viewsPerDay: 9, rate: 0.012, revenue: 7 },
    { key: "pie", title: "Autumn pie week", description: "A slice of seasonal pie with your order.", start: -70, end: -50, viewsPerDay: 20, rate: 0.07, revenue: 24 },
  ],
  "demo-mil-cafe": [{ key: "refill", title: "Study hour refill", description: "Ask for a refill with your afternoon coffee.", start: -10, end: 25, viewsPerDay: 7, rate: 0.06, revenue: 6 }],
  "demo-liv-salon": [
    { key: "blowout", title: "New client blow-out", description: "A blow-out with your first cut.", code: "HELLO", start: -20, end: 30, viewsPerDay: 6, rate: 0.08, revenue: 62 },
    { key: "school", title: "Back to school trims", description: "Quick trims for students.", start: -60, end: -40, viewsPerDay: 5, rate: 0.012, revenue: 30 },
  ],
  "demo-liv-apothecary": [{ key: "flu", title: "Flu season bundle", description: "Tissues, tea and thermometer together.", start: -14, end: 40, viewsPerDay: 8, rate: 0.05, revenue: 28 }],
};

const promoId = (businessId: string, key: string) => createHash("sha256").update(`${businessId}|${key}`).digest("hex").slice(0, 16);

export interface SeedDeps {
  store: SiteStore;
  analytics: AnalyticsStore;
  secret: string;
  insights?: Insights;
  now?: number;
}

const hashFor = (secret: string, email: string) => createOtpService({ secret, sender: null }).contactHash(normalizeContact(email));

export async function seedDemo(deps: SeedDeps): Promise<void> {
  const now = deps.now ?? Date.now();
  const today = todayIn(now);
  const stamp = new Date(now).toISOString();

  // Check every business before changing any: a real claim is never overwritten.
  for (const owner of DEMO_OWNERS) {
    for (const businessId of owner.businesses) {
      const record = await deps.store.get(businessId);
      if (record?.claimedBy && record.claimedBy.contactHash !== hashFor(deps.secret, owner.email)) {
        throw new Error(`${businessId} is already claimed by someone else. Release it first: npm run claims -- release ${businessId}`);
      }
    }
  }

  for (const owner of DEMO_OWNERS) {
    const contact = normalizeContact(owner.email);
    const hash = hashFor(deps.secret, owner.email);
    for (const businessId of owner.businesses) {
      const spec = DEMO_SPECS[businessId];
      const deals = DEALS[businessId] ?? [];
      const promotions: Promotion[] = deals.map((d) => {
        const endsOn = addDays(today, d.end);
        return {
          id: promoId(businessId, d.key),
          title: d.title,
          description: d.description,
          ...(d.code ? { code: d.code } : {}),
          endsOn,
          expiresAt: endOfDayInNewJersey(endsOn)!,
        };
      });
      const generated: DemoPromo[] = deals.map((d) => ({
        id: promoId(businessId, d.key),
        startDay: addDays(today, d.start),
        endDay: addDays(today, d.end),
        viewsPerDay: d.viewsPerDay,
        rate: d.rate,
        revenue: d.revenue,
      }));
      await deps.store.update(businessId, (r) => ({
        ...r,
        siteStatus: r.siteStatus === "published" ? "published" : "claimed",
        claimedBy: { channel: "email", masked: contact.masked, contactHash: hash, matchesRecord: false },
        claimVerifiedAt: stamp,
        approvedAt: stamp,
        takenDownAt: null,
        takenDownReason: null,
        promotions,
      }));
      await deps.analytics.claim(businessId, hash);
      await deps.analytics.tenant(businessId).saveProfile({ name: spec.name, group: spec.group, owner: hash, demo: { key: businessId, promotions: generated } });
      await deps.analytics.tenant(businessId).clearInsights();
    }
  }
  for (const key of DEMO_PEERS) {
    const spec = DEMO_SPECS[key];
    await deps.analytics.tenant(key).saveProfile({ name: spec.name, group: spec.group, owner: null, demo: { key, promotions: [] } });
  }
}

/** Takes the demo owners and peers away again. Anything someone else holds is left alone. */
export async function removeDemo(deps: SeedDeps): Promise<void> {
  for (const owner of DEMO_OWNERS) {
    for (const businessId of owner.businesses) {
      const record = await deps.store.get(businessId);
      if (record?.claimedBy?.contactHash !== hashFor(deps.secret, owner.email)) continue;
      await releaseClaim(deps.store, businessId, deps.insights, new Date(deps.now ?? Date.now()), deps.analytics);
    }
  }
  for (const key of DEMO_PEERS) await deps.analytics.remove(key);
}
