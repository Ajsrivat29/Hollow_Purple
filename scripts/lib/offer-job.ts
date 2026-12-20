import { mkdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { offerIdentity, offerScanPath, publishedOffers, readOfferState, type OfferScanState } from "@/lib/server/offer-store";
import type { OsmPlace } from "@/lib/server/places/osm-normalize";
import { databaseUrl, readSavedJson, writeAtomic } from "@/lib/server/storage/files";
import { makeOfferAgents } from "./offer-agents";
import { makeOfferCrawler } from "./offer-crawl";
import { scanBusinessOffers } from "./offer-scan";

type ScanOptions = {
  places: OsmPlace[];
  placeId?: string;
  limit: number;
  budget: number;
  dailyLimit: number;
  /** Also revisit a business with offers showing once one of them has less than this long left. */
  renewWithin?: number;
  /** Start no new business after this time: a serverless run is cut off at its limit. */
  deadline?: number;
  onBusiness?: (place: OsmPlace, result: Awaited<ReturnType<typeof scanBusinessOffers>>, active: number) => void;
};

export function offerLimit(value: string, name: string, maximum: number): number {
  const count = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(count) || count < 1 || count > maximum) {
    throw new Error(`Invalid ${name} (expected 1–${maximum})`);
  }
  return count;
}

export function offerQueue(places: OsmPlace[], state: OfferScanState, options: { placeId?: string; limit: number; dueOnly: boolean; renewWithin?: number }, now = Date.now()) {
  const runningOut = (place: OsmPlace) => {
    const record = state[place.id];
    if (!options.renewWithin || !record || !publishedOffers(record, offerIdentity(place), now).length) return false;
    return Object.values(record.pages).some(({ offers }) => offers.some((offer) => offer.verifiedUntil - now < options.renewWithin!));
  };
  const priority = (place: OsmPlace) => {
    const record = state[place.id];
    if (!record || record.identity !== offerIdentity(place)) return 1;
    return publishedOffers(record, record.identity, now).length ? 0 : 2;
  };
  return places.filter((place) => {
    if (options.placeId) return place.id === options.placeId;
    const previous = state[place.id];
    return !options.dueOnly || !previous || previous.identity !== offerIdentity(place) || previous.nextScan <= now || runningOut(place);
  }).sort((a, b) => priority(a) - priority(b) || (state[a.id]?.nextScan ?? 0) - (state[b.id]?.nextScan ?? 0)).slice(0, options.limit);
}

export { readOfferState };

const MAX_FAILURES_IN_A_ROW = 3;
/** A running scan touches its lock after every business, so one this old was left by a process that was stopped. */
const STALE_LOCK_MS = 15 * 60_000;

async function takeLock(lock: string): Promise<boolean> {
  const create = () => writeFile(lock, "", { flag: "wx" }).then(() => true, (error: NodeJS.ErrnoException) => {
    if (error.code === "EEXIST") return false;
    throw error;
  });
  if (await create()) return true;
  const age = await stat(lock).then(({ mtimeMs }) => Date.now() - mtimeMs, () => Infinity);
  if (age < STALE_LOCK_MS) return false;
  await rm(lock, { force: true });
  return create();
}

const utcDay = () => new Date().toISOString().slice(0, 10);

export async function publishOffers(
  options: ScanOptions,
  deps = { crawl: makeOfferCrawler(), createAgents: makeOfferAgents },
) {
  const file = offerScanPath();
  // With a database the lock only has to hold within one copy of the app; the daily check spaces runs out.
  const lock = databaseUrl() ? path.join(os.tmpdir(), "essex-offers.lock") : `${file}.lock`;
  const usageFile = `${file}.usage`;
  await mkdir(path.dirname(lock), { recursive: true });
  if (!await takeLock(lock)) return { status: "busy" as const };

  try {
    const state = await readOfferState();
    const usage = ((await readSavedJson(usageFile)) ?? { day: utcDay(), calls: 0 }) as { day: string; calls: number };
    if (!Number.isSafeInteger(usage.calls) || usage.calls < 0 || !/^\d{4}-\d{2}-\d{2}$/.test(usage.day)) {
      throw new Error("Invalid offer quota state");
    }
    const dailyRemaining = Math.max(0, options.dailyLimit - (usage.day === utcDay() ? usage.calls : 0));
    const budget = Math.min(options.budget, dailyRemaining);
    // A renewal costs no model call when the page hasn't changed, so it goes on without any budget left.
    if (dailyRemaining < 2 && !options.renewWithin) return { status: "quota" as const };

    const queue = offerQueue(options.places, state, { ...options, dueOnly: true });
    const currentIds = new Set(options.places.map(({ id }) => id));
    const obsolete = Object.keys(state).filter((id) => !currentIds.has(id));
    if (obsolete.length) {
      for (const id of obsolete) delete state[id];
      await writeAtomic(file, JSON.stringify(state));
    }
    const agents = deps.createAgents(budget, undefined, async () => {
      const today = utcDay();
      if (usage.day !== today) Object.assign(usage, { day: today, calls: 0 });
      usage.calls++;
      await writeAtomic(usageFile, JSON.stringify(usage));
    });
    /** After repeated failures, a renewal run stops asking models but still renews pages that haven't changed. */
    let modelsDown = false;
    const reader = { ...agents, remaining: () => (modelsDown ? 0 : agents.remaining()) };
    const checked: Record<string, number> = {};
    let offers = 0;
    let visited = 0;
    let status: "complete" | "model-error" = "complete";
    /** One unreadable reply costs one business; several in a row mean the models are unavailable. */
    let failures = 0;
    for (const place of queue) {
      if ((!options.renewWithin && agents.remaining() < 2) || (options.deadline !== undefined && Date.now() >= options.deadline)) break;
      const result = await scanBusinessOffers(place, state[place.id], deps.crawl, reader, Date.now());
      visited++;
      checked[result.status] = (checked[result.status] ?? 0) + 1;
      state[place.id] = result.record;
      await writeAtomic(file, JSON.stringify(state));
      await utimes(lock, new Date(), new Date());
      const active = publishedOffers(result.record, offerIdentity(place), Date.now()).length;
      offers += active;
      options.onBusiness?.(place, result, active);
      failures = result.status === "model-error" ? failures + 1 : 0;
      if (failures >= MAX_FAILURES_IN_A_ROW) {
        status = "model-error";
        if (!options.renewWithin) break;
        modelsDown = true;
      }
    }
    return { status, checked, offers, deferredBusinesses: queue.length - visited, modelCalls: budget - agents.remaining() };
  } finally {
    await rm(lock, { force: true });
  }
}
