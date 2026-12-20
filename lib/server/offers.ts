import "server-only";

import { readFile, stat } from "node:fs/promises";
import path from "node:path";

import { isOfferActive, parseOffer } from "@/lib/offer-utils";
import { publicPromotions } from "@/lib/server/account/promotions";
import { getServerEnv } from "@/lib/server/env";
import { distinctOffers, offerIdentity, offerScanPath, publishedOffers, readOfferState, type OfferScanState } from "@/lib/server/offer-store";
import type { OsmPlace } from "@/lib/server/places/osm-normalize";
import { getSiteStore, sitesDir } from "@/lib/server/sites/store";
import { ifMissing, stat as savedStat } from "@/lib/server/storage/files";
import type { Offer } from "@/lib/types";

const OFFERS_PATH = path.join(process.cwd(), "data", "offers.json");

let cached: { mtimeMs: number; offers: Map<string, Offer> } | null = null;
let discovery: { path: string; mtimeMs: number; state: OfferScanState } | null = null;

/**
 * Loads data/offers.json, keyed by place ID. Re-reads only when the file
 * changes, so offers can be edited without restarting the server.
 */
async function loadOffers(): Promise<Map<string, Offer>> {
  try {
    const { mtimeMs } = await stat(OFFERS_PATH);
    if (cached && cached.mtimeMs === mtimeMs) return cached.offers;

    const json = JSON.parse(await readFile(OFFERS_PATH, "utf8")) as { offers?: Record<string, unknown> };
    const offers = new Map<string, Offer>();
    for (const [placeId, raw] of Object.entries(json.offers ?? {})) {
      const { offer, problem } = parseOffer(raw);
      if (offer) offers.set(placeId, offer);
      else console.warn(`[offers] skipping offer for ${placeId}: ${problem}`);
    }
    cached = { mtimeMs, offers };
    return offers;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error("[offers] could not read data/offers.json", err);
    }
    return cached?.offers ?? new Map();
  }
}

/** What the offer finder has found, read again only when it changes. A failed read keeps the last good copy. */
async function loadDiscovered(): Promise<OfferScanState> {
  const file = offerScanPath();
  try {
    const mtimeMs = await savedStat(file).then((info) => info.mtimeMs).catch(ifMissing(0));
    if (discovery?.path === file && discovery.mtimeMs === mtimeMs) return discovery.state;
    const state = await readOfferState();
    discovery = { path: file, mtimeMs, state };
    return state;
  } catch (err) {
    console.warn("[offers] could not read the offers found so far:", (err as Error).name);
    return discovery?.path === file ? discovery.state : {};
  }
}

/** Promotions owners have posted from their accounts. A problem here never hides the other offers. */
async function loadOwnerPromotions(now: number): Promise<Map<string, Offer[]>> {
  try {
    const env = getServerEnv();
    const records = await getSiteStore(sitesDir(env.sitesDataDir)).list();
    return new Map(records.map((r) => [r.businessId, publicPromotions(r, { claimReview: env.claimReview, now })]));
  } catch (err) {
    console.warn("[offers] could not read owner promotions:", (err as Error).name);
    return new Map();
  }
}

/** Demo mode only: owners' promotions plus the fictional samples in data/offers.json. */
export async function getDemoOffers(): Promise<(placeId: string) => Offer[]> {
  const now = Date.now();
  const [samples, owners] = await Promise.all([loadOffers(), loadOwnerPromotions(now)]);
  return (placeId) => {
    const sample = samples.get(placeId);
    return distinctOffers([...(owners.get(placeId) ?? []), ...(sample && isOfferActive(sample, now) ? [sample] : [])]);
  };
}

/** Real listings: owners' promotions and deals verified on the business's own website. Never the samples. */
export async function getActiveOffers(): Promise<(place: OsmPlace | string) => Offer[]> {
  const now = Date.now();
  const [discovered, owners] = await Promise.all([loadDiscovered(), loadOwnerPromotions(now)]);
  return (place) => {
    const id = typeof place === "string" ? place : place.id;
    const posted = owners.get(id) ?? [];
    if (typeof place === "string") return distinctOffers(posted);
    return distinctOffers([...posted, ...publishedOffers(discovered[id], offerIdentity(place), now)]);
  };
}
