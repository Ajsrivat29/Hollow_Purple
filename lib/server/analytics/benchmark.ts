/**
 * "Similar businesses nearby", without identifying any of them.
 *
 * Rules:
 *  - the same kind of business, and never one of the asker's own
 *  - real businesses are only averaged with real ones, demos with demos
 *  - a real business counts only while someone holds it (and, where claim
 *    review is on, once approved), so invented claims can't be used to work out
 *    a competitor's numbers by averaging them with known ones
 *  - a number is shown only when at least BENCHMARK_MIN businesses have it
 *  - only a rounded average leaves this file: no names, ids, ranges or counts
 */
import { BENCHMARK_MIN } from "../../analytics/types.ts";
import type { SiteRecord } from "../../sites/schemas.ts";
import { awaitsReview, hasOwner } from "../account/ownership.ts";
import { loadSource } from "./adapters.ts";
import { weekNumbers, type LocalAverages } from "./calc.ts";
import { GROUP_LABELS, type AnalyticsStore, type Group, type Profile } from "./store.ts";
import { addDays, todayIn } from "./time.ts";

type Measure = keyof LocalAverages;
const MEASURES: Measure[] = ["visits", "websiteVisitors", "newReviews", "rating"];
/** Coarse enough that one business's exact figure can't be read back. */
const ROUND_TO: Record<Measure, number> = { visits: 5, websiteVisitors: 5, newReviews: 1, rating: 0.1 };

export interface BenchmarkDeps {
  analytics: AnalyticsStore;
  records: () => Promise<SiteRecord[]>;
  claimReview: boolean;
}

export async function localAverages(
  deps: BenchmarkDeps,
  asker: { businessIds: string[]; group: Group; demo: boolean; now: number },
): Promise<{ averages: LocalAverages; note: string }> {
  const records = new Map((await deps.records()).map((r) => [r.businessId, r]));
  const counts = (p: Profile) => {
    if (p.group !== asker.group || asker.businessIds.includes(p.businessId) || Boolean(p.demo) !== asker.demo) return false;
    if (asker.demo && p.owner === null) return true; // an invented peer
    const record = records.get(p.businessId);
    return Boolean(record && hasOwner(record) && record.claimedBy!.contactHash === p.owner && !awaitsReview(record, deps.claimReview));
  };
  const pool = (await deps.analytics.profiles()).filter(counts);

  const today = todayIn(asker.now);
  const values: Record<Measure, number[]> = { visits: [], websiteVisitors: [], newReviews: [], rating: [] };
  if (pool.length >= BENCHMARK_MIN) {
    for (const profile of pool) {
      const tenant = deps.analytics.tenant(profile.businessId);
      const window = (days: number) => ({ from: addDays(today, -days), to: today, now: asker.now });
      const [foot_traffic, web, reviews] = await Promise.all([
        loadSource(tenant, profile, "foot_traffic", window(7)),
        loadSource(tenant, profile, "web", window(7)),
        loadSource(tenant, profile, "reviews", window(90)),
      ]);
      const week = weekNumbers({ foot_traffic, web, reviews, pos: { origin: "none", rows: [] } }, asker.now);
      for (const measure of MEASURES) {
        const value = week[measure];
        // A business with no website events has nothing to say about online visitors.
        if (value === null || (measure === "websiteVisitors" && web.rows.length === 0) || (measure === "newReviews" && reviews.rows.length === 0)) continue;
        values[measure].push(value);
      }
    }
  }

  const averages: LocalAverages = {};
  for (const measure of MEASURES) {
    const list = values[measure];
    if (list.length < BENCHMARK_MIN) continue;
    const mean = list.reduce((a, b) => a + b, 0) / list.length;
    const step = ROUND_TO[measure];
    averages[measure] = Math.round(Math.round(mean / step) * step * 10) / 10;
  }
  const kind = GROUP_LABELS[asker.group];
  return {
    averages,
    note: Object.keys(averages).length
      ? `Anonymous, rounded average of ${asker.demo ? "demo " : ""}${kind} on Essex Local. No single business can be seen.`
      : `A local average appears once at least ${BENCHMARK_MIN} other ${kind} have data here. We never show another business on its own.`,
  };
}
