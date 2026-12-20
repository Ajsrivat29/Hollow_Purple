/**
 * What the offer finder has found, and which of it may be shown.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import path from "node:path";

import type { Offer } from "../types.ts";
import { databaseUrl, dataRoot, ifMissing, readFile } from "./storage/files.ts";

export const OFFER_RECHECK_MS = 72 * 60 * 60_000;

export interface VerifiedOffer extends Offer {
  sourceUrl: string;
  quote: string;
  startsAt: string | null;
  verifiedUntil: number;
}

export interface OfferScanRecord {
  identity: string;
  nextScan: number;
  pages: Record<string, { digest: string; offers: VerifiedOffer[] }>;
}

export type OfferScanState = Record<string, OfferScanRecord>;

export function offerScanPath(): string {
  const configuredPath = process.env.OFFER_SCAN_STATE_PATH;
  // The scheduler writes this file at runtime, including on mounted volumes.
  if (configuredPath) return path.resolve(/* turbopackIgnore: true */ configuredPath);
  // Where saved data lives in a database, the findings go there too: a serverless disk keeps nothing.
  if (databaseUrl()) return path.join(/* turbopackIgnore: true */ dataRoot(), "offers", "found-2.json");
  return path.join(process.cwd(), "data", "cache", "discovered-offers.json");
}

/** Findings published with the app, so a new deployment or a fresh clone shows offers before its first check. */
const SEED_PATH = path.join(process.cwd(), "data", "snapshot", "offers.json");

async function readState(file: string): Promise<OfferScanState> {
  const text = await readFile(file, "utf8").catch(ifMissing(null));
  return text === null ? {} : (JSON.parse(text) as OfferScanState);
}

/** The published findings, with anything checked since laid over them business by business. */
export async function readOfferState(): Promise<OfferScanState> {
  // A state file chosen by hand stands alone.
  const [published, saved] = await Promise.all([process.env.OFFER_SCAN_STATE_PATH ? {} : readState(SEED_PATH), readState(offerScanPath())]);
  return { ...published, ...saved };
}

export const offerIdentity = (place: { name: string; fullAddress: string; website: string | null }) =>
  JSON.stringify([place.name, place.fullAddress, place.website]);

export function offerKey(offer: Offer): string {
  return JSON.stringify([
    offer.title.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""),
    offer.code?.toLowerCase() ?? "",
  ]);
}

export function distinctOffers<T extends Offer>(offers: T[]): T[] {
  const seen = new Set<string>();
  return offers.filter((offer) => {
    const key = offerKey(offer);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
// "may" is left out on purpose: it is also an everyday word. A short form only counts when a day or a full stop follows.
const MONTH_WORD = /\b(january|february|march|april|june|july|august|september|october|november|december)\b|\b(jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)(?=\.|\s+\d)/gi;

/**
 * An offer with no end date whose own wording names only some other month ("All November long" in
 * December) is old page text. This month and the next are fine. (Rule from the edwin branch.)
 */
export function namesAnotherMonth(offer: Pick<VerifiedOffer, "title" | "description" | "quote">, now: number): boolean {
  const current = new Date(now).getUTCMonth();
  const named = [...`${offer.title} ${offer.description} ${offer.quote}`.matchAll(MONTH_WORD)]
    .map((match) => MONTHS.findIndex((month) => month.startsWith((match[1] ?? match[2]).toLowerCase().slice(0, 3))));
  return named.length > 0 && !named.some((month) => month === current || month === (current + 1) % 12);
}

export function publishedOffers(record: OfferScanRecord | undefined, identity: string, now: number): Offer[] {
  if (!record || record.identity !== identity) return [];
  return distinctOffers(Object.values(record.pages).flatMap(({ offers }) => offers)
    .filter((offer) => offer.verifiedUntil > now &&
      (offer.expiresAt === null ? !namesAnotherMonth(offer, now) : Date.parse(offer.expiresAt) > now) &&
      (offer.startsAt === null || Date.parse(offer.startsAt) <= now))
    .map(({ title, description, expiresAt, code, sourceUrl, eligibility, locations, verifiedUntil }) =>
      ({ title, description, expiresAt, code, sourceUrl, eligibility, locations,
        verifiedAt: new Date(verifiedUntil - OFFER_RECHECK_MS).toISOString() })));
}
