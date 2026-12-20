import { createHash } from "node:crypto";

import { OFFER_RECHECK_MS, offerIdentity, type OfferScanRecord } from "@/lib/server/offer-store";
import type { OsmPlace } from "@/lib/server/places/osm-normalize";
import { verifyPageOffers, type makeOfferAgents } from "./offer-agents";
import { eligibleWebsite, type makeOfferCrawler } from "./offer-crawl";

const hour = 60 * 60_000;
const verificationVersion = "offer-verification-v4\0";

type PageReview = {
  url: string;
  outcome: "unavailable" | "cached" | "deferred" | "model-error" | "reviewed";
  extracted?: number;
  verified?: number;
};

export async function scanBusinessOffers(
  place: OsmPlace,
  previous: OfferScanRecord | undefined,
  crawl: ReturnType<typeof makeOfferCrawler>,
  agents: ReturnType<typeof makeOfferAgents> | null,
  now: number,
) {
  const identity = offerIdentity(place);
  const old = previous?.identity === identity ? previous.pages : {};
  const record: OfferScanRecord = { identity, pages: old, nextScan: now + 6 * hour };
  const reviews: PageReview[] = [];
  const website = eligibleWebsite(place.website);
  if (place.isChain || !website) return { record, status: "ineligible", candidates: 0, reviews };
  let site: Awaited<ReturnType<typeof crawl>>;
  try {
    site = await crawl(place, website);
  } catch {
    return { record, status: "retry", candidates: 0, reviews };
  }
  if (!site.verified) return { record: { ...record, pages: {}, nextScan: now + 168 * hour }, status: "unverified", candidates: 0, reviews };
  if (!agents) return { record, status: "verified", candidates: site.pages.length, reviews };

  record.pages = {};
  for (const failed of site.failed) {
    if (old[failed]) record.pages[failed] = old[failed];
    reviews.push({ url: failed, outcome: "unavailable" });
  }
  let status: "verified" | "retry" | "model-error" = site.failed.length ? "retry" : "verified";
  for (const page of site.pages) {
    const digest = createHash("sha256").update(verificationVersion).update(page.text).digest("hex");
    const cached = old[page.url];
    if (cached?.digest === digest) {
      record.pages[page.url] = { digest, offers: cached.offers.map((offer) => ({ ...offer, verifiedUntil: now + OFFER_RECHECK_MS })) };
      reviews.push({ url: page.url, outcome: "cached", verified: cached.offers.length });
      continue;
    }
    if (cached) {
      record.pages[page.url] = { ...cached, offers: cached.offers.filter(({ quote }) => page.text.includes(quote)) };
    }
    if (status === "model-error" || agents.remaining() < 2) {
      if (status !== "model-error") status = "retry";
      reviews.push({ url: page.url, outcome: "deferred" });
      continue;
    }
    try {
      const { offers, candidates } = await verifyPageOffers(page, place, agents.generate, now);
      // Models don't always answer the same way, so one "no offers" doesn't retire a deal whose exact words are still on the
      // page. It stays only for the rest of its current verification and the page is read again next time (its old digest is kept).
      const standing = offers.length ? [] : (cached?.offers ?? []).filter((offer) => offer.verifiedUntil > now && page.text.includes(offer.quote));
      record.pages[page.url] = standing.length && cached ? { digest: cached.digest, offers: standing } : { digest, offers };
      reviews.push({ url: page.url, outcome: "reviewed", extracted: candidates, verified: offers.length });
    } catch {
      status = "model-error";
      reviews.push({ url: page.url, outcome: "model-error" });
    }
  }
  if (status === "verified") {
    record.nextScan = now + (Object.values(record.pages).some((page) => page.offers.length) ? 48 : 168) * hour;
  }
  return { record, status, candidates: site.pages.length, reviews };
}
