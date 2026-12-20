import { parseArgs } from "node:util";

import { distinctOffers, offerIdentity, publishedOffers } from "@/lib/server/offer-store";
import { getDataset, getLocalDataset } from "@/lib/server/places/osm";
import { makeOfferAgents, offerProviderKeys } from "./lib/offer-agents";
import { eligibleWebsite, makeOfferCrawler } from "./lib/offer-crawl";
import { offerLimit, offerQueue, publishOffers, readOfferState } from "./lib/offer-job";
import { scanBusinessOffers } from "./lib/offer-scan";

const { values } = parseArgs({ options: {
  apply: { type: "boolean" }, review: { type: "boolean" }, "dry-run": { type: "boolean" }, inventory: { type: "boolean" },
  place: { type: "string" }, limit: { type: "string" }, "max-calls": { type: "string" },
} });

async function main() {
  const apply = values.apply === true;
  const review = values.review === true;
  if ([apply, review, values["dry-run"], values.inventory].filter(Boolean).length > 1) {
    throw new Error("Choose one of --inventory, --dry-run, --review, or --apply");
  }
  if (apply && process.env.OFFER_SCAN_ENABLED !== "true") {
    throw new Error("Publishing requires OFFER_SCAN_ENABLED=true");
  }
  const keys = offerProviderKeys();
  if ((apply || review) && !keys.openRouter && !keys.gemini) {
    throw new Error("Model reviews require OPENROUTER_API_KEY or a Gemini key");
  }
  const limit = offerLimit(values.limit ?? (review ? "1" : process.env.OFFER_SCAN_LIMIT ?? (apply ? "80" : "5")), "limit", 2_000);
  const budget = offerLimit(values["max-calls"] ?? (review ? "8" : process.env.OFFER_SCAN_MAX_CALLS ?? "40"), "max-calls", 500);
  const dataset = apply ? await getDataset(true) : await getLocalDataset();
  if (!dataset) throw new Error("No OSM dataset available");
  const { places } = dataset;
  const eligible = places.filter((place) => !place.isChain && eligibleWebsite(place.website));
  console.log(JSON.stringify({
    total: places.length, skippedChains: places.filter((place) => place.isChain).length,
    skippedWithoutEligibleWebsite: places.filter((place) => !place.isChain && !eligibleWebsite(place.website)).length,
    eligibleWebsites: eligible.length,
  }));
  if (values.inventory) return;
  if (values.place && !eligible.some((place) => place.id === values.place)) throw new Error("No eligible business with that OSM ID");
  const placeId = values.place;
  if (apply) {
    const dailyLimit = offerLimit(process.env.OFFER_SCAN_DAILY_CALLS ?? "40", "OFFER_SCAN_DAILY_CALLS", 500);
    const result = await publishOffers({
      places: eligible, placeId, limit, budget, dailyLimit,
      onBusiness: placeId ? (place, scan, active) => {
        console.log(JSON.stringify({ placeId: place.id, business: place.name, status: scan.status, promisingPages: scan.candidates, active }));
      } : undefined,
    });
    console.log(JSON.stringify({ mode: "apply", ...result }));
    if (result.status === "model-error") throw new Error("Provider call failed. Progress was saved for a later retry.");
    return;
  }

  const state = review ? {} : await readOfferState();
  const queue = offerQueue(eligible, state, { placeId, limit, dueOnly: false });
  const crawl = makeOfferCrawler();
  const agents = review ? makeOfferAgents(budget) : null;
  const checked: Record<string, number> = {};
  let offers = 0;
  let visited = 0;
  for (const place of queue) {
    if (agents && agents.remaining() < 2) break;
    const result = await scanBusinessOffers(place, state[place.id], crawl, agents, Date.now());
    visited++;
    checked[result.status] = (checked[result.status] ?? 0) + 1;
    const active = publishedOffers(result.record, offerIdentity(place), Date.now()).length;
    offers += active;
    console.log(JSON.stringify({
      placeId: place.id, business: place.name, status: result.status, promisingPages: result.candidates, active,
      ...(review ? {
        pages: result.reviews,
        verifiedOffers: distinctOffers(Object.values(result.record.pages).flatMap((page) => page.offers)),
      } : {}),
    }));
    if (result.status === "model-error") throw new Error("Provider call failed during review.");
  }
  console.log(JSON.stringify({
    mode: review ? "review" : "dry-run",
    checked,
    deferredBusinesses: queue.length - visited,
    offers,
    modelCalls: agents ? budget - agents.remaining() : 0,
  }));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error && /^(Publishing requires|Model reviews require|No eligible|Invalid |Choose one of|Provider call failed)/.test(error.message)
    ? error.message : "Offer scan failed. Check the OSM cache, state path, and filesystem permissions.");
  process.exitCode = 1;
});
