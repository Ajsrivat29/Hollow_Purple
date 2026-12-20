/**
 * The real "website and listing" source: records views and clicks for claimed
 * businesses as they happen. The caller has already decided the visit counts
 * (claimed, not a program, not the owner).
 *
 * Nothing about the visitor is stored: only a fingerprint that changes every
 * day and differs per business, so nobody can be followed across days or shops,
 * and the kind of site they came from, never the address.
 */
import { createHmac } from "node:crypto";

import type { ClickAction } from "../../analytics/types.ts";
import type { SiteRecord } from "../../sites/schemas.ts";
import { awaitsReview } from "../account/ownership.ts";
import { isRunning } from "../account/promotions.ts";
import type { MetricRow } from "./rows.ts";
import type { AnalyticsStore } from "./store.ts";
import { todayIn } from "./time.ts";

export interface Visitor {
  ip: string;
  userAgent: string;
  referer: string | null;
  /** The host the request came to, to tell our own pages from other sites. */
  host: string | null;
}

export function referrerKind(referer: string | null, host: string | null): string {
  if (!referer) return "Direct";
  let from: URL;
  try {
    from = new URL(referer);
  } catch {
    return "Direct";
  }
  if (host && from.host === host) return "Essex Local directory";
  const name = from.hostname.replace(/^www\./, "");
  if (/(^|\.)(google|bing|duckduckgo|yahoo|ecosia)\./.test(`${name}.`)) return "Search";
  if (/(^|\.)(facebook|instagram|tiktok|twitter|linkedin|pinterest|nextdoor)\.com$|^(t\.co|x\.com)$/.test(name)) return "Social";
  return "Other sites";
}

export function createIngest(deps: { analytics: AnalyticsStore; secret: string; claimReview: boolean; now?: () => number }) {
  const now = deps.now ?? Date.now;

  async function open(record: SiteRecord, visitor: Visitor) {
    const businessId = record.businessId;
    await deps.analytics.claim(businessId, record.claimedBy!.contactHash);
    const ts = now();
    const who = createHmac("sha256", deps.secret)
      .update(`visitor|${todayIn(ts)}|${businessId}|${visitor.ip}|${visitor.userAgent}`)
      .digest("hex")
      .slice(0, 16);
    return { tenant: deps.analytics.tenant(businessId), base: { business_id: businessId, ts, origin: "live" as const, value: 1 } as const, who };
  }

  return {
    /** A listing opened or a website page loaded. Opening a listing also shows its running promotions. */
    async view(record: SiteRecord, page: "listing" | "website", visitor: Visitor): Promise<void> {
      const { tenant, base, who } = await open(record, visitor);
      const rows: MetricRow[] = [
        { ...base, source: "web", metric: "page_view", page, who, referrer: referrerKind(visitor.referer, visitor.host) },
      ];
      if (page === "listing" && !awaitsReview(record, deps.claimReview)) {
        for (const promo of record.promotions.filter((p) => isRunning(p, base.ts))) {
          rows.push({ ...base, source: "promotions", metric: "promo_view", promoId: promo.id, who });
        }
      }
      await tenant.append(rows);
    },

    /** Someone used a button: call, get directions, or order or book. */
    async click(record: SiteRecord, action: ClickAction, page: "listing" | "website", visitor: Visitor): Promise<void> {
      const { tenant, base, who } = await open(record, visitor);
      await tenant.append([{ ...base, source: "web", metric: "action_click", action, page, who }]);
    },
  };
}

export type Ingest = ReturnType<typeof createIngest>;

/**
 * Published pages carry no scripts, so clicks are reported with the browser's
 * own `ping` attribute, added as the page is served. Browsers that don't send
 * pings (Firefox, by default) simply aren't counted.
 */
export function addClickPings(html: string, slug: string): string {
  return html.replace(/<a(?![^>]*\sping=) ([^>]*?)href="([^"]*)"/g, (tag, before: string, href: string) => {
    let action: ClickAction | null = null;
    if (href.startsWith("tel:")) action = "call";
    else if (href.startsWith("https://www.google.com/maps/")) action = "directions";
    else if (href.startsWith("https://") && !/^https:\/\/([a-z0-9-]+\.)?(facebook|instagram)\.com([/?#]|$)/i.test(href)) action = "order";
    return action ? `<a ping="/b/${slug}/hit?a=${action}" ${before}href="${href}"` : tag;
  });
}
