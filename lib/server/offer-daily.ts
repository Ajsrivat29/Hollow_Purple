import "server-only";

import { OFFER_RECHECK_MS, offerScanPath } from "@/lib/server/offer-store";
import { getDataset } from "@/lib/server/places/osm";
import { readSavedJson, writeAtomic } from "@/lib/server/storage/files";
import { eligibleWebsite } from "@/scripts/lib/offer-crawl";
import { offerLimit, publishOffers } from "@/scripts/lib/offer-job";

/**
 * The offer check for a serverless host, run once a day by Vercel Cron: first the
 * businesses whose offers are showing (an unchanged page costs no AI call), then
 * others that are due, until the time or the day's AI calls run out.
 */

const MINUTE = 60_000;
/** The route that runs this has no password unless CRON_SECRET is set, so runs are spaced out. */
export const DAILY_COOLDOWN_MS = 60 * MINUTE;
/** Leaves room inside the 300-second limit for the business being checked when time is up. */
const RUN_MS = 200_000;
const BUSINESSES = 80;

function dailyCalls(): number {
  try {
    return offerLimit(process.env.OFFER_SCAN_DAILY_CALLS?.trim() || "100", "OFFER_SCAN_DAILY_CALLS", 500);
  } catch {
    return 100;
  }
}

export async function runDailyOffers(publish: typeof publishOffers = publishOffers, now = Date.now()) {
  const marker = `${offerScanPath()}.last-run`;
  const last = (await readSavedJson(marker)) as { startedAt?: number } | null;
  if (last?.startedAt && now - last.startedAt < DAILY_COOLDOWN_MS) return { status: "recent" as const };
  await writeAtomic(marker, JSON.stringify({ startedAt: now }));

  const { places } = await getDataset();
  const calls = dailyCalls();
  const result = await publish({
    places: places.filter((place) => !place.isChain && eligibleWebsite(place.website)),
    limit: BUSINESSES, budget: calls, dailyLimit: calls, renewWithin: OFFER_RECHECK_MS, deadline: now + RUN_MS,
  });
  console.info("[offers] daily check", JSON.stringify(result));
  await writeAtomic(marker, JSON.stringify({ startedAt: now, result }));
  return result;
}
