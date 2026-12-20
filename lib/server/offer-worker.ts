import "server-only";

import { offerProviderKeys } from "@/scripts/lib/offer-agents";
import { eligibleWebsite } from "@/scripts/lib/offer-crawl";
import { offerLimit, publishOffers } from "@/scripts/lib/offer-job";
import { singleton } from "@/lib/server/cache";
import { getDataset } from "@/lib/server/places/osm";

const minute = 60_000;
const state = singleton("offer-worker", () => ({ started: false }));

export function startOfferWorker() {
  // On Vercel nothing runs between requests: app/api/cron/offers does this once a day instead.
  if (state.started || process.env.VERCEL || process.env.OFFER_SCAN_ENABLED !== "true" || process.env.OFFER_SCAN_BACKGROUND === "false" ||
      process.env.PLACES_DEMO_MODE === "true") return;

  const keys = offerProviderKeys();
  if (!keys.openRouter && !keys.gemini) {
    console.warn("[offers] Background discovery needs OPENROUTER_API_KEY or a Gemini key.");
    return;
  }

  const period = offerLimit(process.env.OFFER_SCAN_INTERVAL_MINUTES ?? "15", "OFFER_SCAN_INTERVAL_MINUTES", 1_440) * minute;
  const limit = offerLimit(process.env.OFFER_SCAN_BACKGROUND_BATCH ?? "8", "OFFER_SCAN_BACKGROUND_BATCH", 80);
  const dailyLimit = offerLimit(process.env.OFFER_SCAN_DAILY_CALLS ?? "40", "OFFER_SCAN_DAILY_CALLS", 500);
  const budget = Math.min(8, offerLimit(process.env.OFFER_SCAN_MAX_CALLS ?? "40", "OFFER_SCAN_MAX_CALLS", 500));
  state.started = true;

  async function tick() {
    let delay = period;
    try {
      const { places } = await getDataset();
      const result = await publishOffers({
        places: places.filter((place) => !place.isChain && eligibleWebsite(place.website)), limit, budget, dailyLimit,
      });
      if (result.status === "quota") {
        const tomorrow = new Date();
        tomorrow.setUTCHours(24, 0, 0, 0);
        delay = Math.max(period, tomorrow.getTime() - Date.now());
      } else if (result.status === "model-error") {
        console.warn("[offers] Model unavailable. Saved verified deals and paused scanning for an hour.");
        delay = Math.max(period, 60 * minute);
      } else if (result.status === "complete" && Object.keys(result.checked).length) {
        console.info("[offers] Background scan", { checked: result.checked, offers: result.offers, modelCalls: result.modelCalls });
      }
    } catch {
      console.warn("[offers] Background scan will retry. Check the dataset and the offer state directory.");
    } finally {
      setTimeout(tick, delay).unref();
    }
  }

  setTimeout(tick, 1_000).unref();
}
