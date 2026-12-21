import { setTimeout } from "node:timers/promises";

import robotsParser from "robots-parser";

import { appendSpace, attrOf, bodyOf, parseHtml, queryAll, queryOne, removeElements, textOf } from "@/lib/server/places/html-dom";

import { httpsUrl, readWebsite, websiteHost, WEBSITE_CRAWLER, WebsiteStatusError } from "@/lib/server/places/public-website";
import type { OsmPlace } from "@/lib/server/places/osm-normalize";
import { identityText, provesLocation } from "@/lib/server/places/website-identity";

export interface Evidence {
  url: string;
  text: string;
}

const offerPath = /\b(?:specials?|offers?|promotions?|deals?|discounts?|coupons?|happy[- ]hour|savings)\b/i;
const offerText = /\b(?:\d+\s*%\s*off|\d+\s*%\s*(?:[a-z]+\s+){0,2}discount|\d+(?:\.\d{1,2})?\s+dollars? off|buy (?:one|\d+) get|happy hour|complimentary|limited[- ]time (?:offers?|deals?)|(?:use|enter) (?:promo(?:tional)? |coupon )?code|(?:free|off) (?:with|when|on (?:your|orders?))|(?:weekdays?|weekends?|lunch|dinner|daily|weekly|seasonal) specials?)\b|\$\s*\d+(?:\.\d{1,2})?\s*off/i;
const directories = /(^|\.)(?:facebook\.com|instagram\.com|yelp\.com|linktr\.ee|google\.com|doordash\.com|ubereats\.com|grubhub\.com|yellowpages\.com|tripadvisor\.com)$/i;
export const cleanText = (text: string) => text.normalize("NFKC").replace(/\s+/g, " ").trim();

export function eligibleWebsite(value: string | null): URL | null {
  try {
    if (!value) return null;
    const url = httpsUrl(value.replace(/^http:/i, "https:"));
    if (directories.test(url.hostname)) return null;
    url.hash = "";
    url.search = "";
    return url;
  } catch {
    return null;
  }
}

const contactPath = /\b(?:contact|locations?|visit|find us|about|directions)\b/i;

/** What a visitor reads, plus the structured business details search engines read. */
function readableText(html: string): string {
  const doc = parseHtml(html);
  const structured = textOf(queryAll(doc, 'script[type="application/ld+json"]'));
  removeElements(doc, "script, style, template, noscript, [hidden], [aria-hidden=true]");
  // Neighbouring elements must not run together: "10 Elm St</p><a>Contact" is not "StContact".
  appendSpace(doc, "p, div, li, h1, h2, h3, h4, h5, h6, br, section, article, address, header, footer, a, span, td, th");
  return cleanText(`${textOf(bodyOf(doc))} ${structured}`);
}

class RobotsDenied extends Error {}

export function makeOfferCrawler(fetchPage = readWebsite, sleep: (delay: number) => Promise<void> = setTimeout) {
  const policies = new Map<string, Promise<ReturnType<typeof robotsParser>>>();
  const lastAccess = new Map<string, number>();

  async function throttle(url: URL, delay = 1_250) {
    const domain = websiteHost(url);
    const at = Math.max(Date.now(), (lastAccess.get(domain) ?? 0) + delay);
    lastAccess.set(domain, at);
    if (at > Date.now()) await sleep(at - Date.now());
  }

  async function policy(url: URL) {
    const robotsUrl = new URL("/robots.txt", url);
    let pending = policies.get(robotsUrl.origin);
    if (!pending) {
      // Some sites answer with a web page here. It is read the same way: any rules in it apply, and a page has none.
      pending = fetchPage(robotsUrl, "GET", (hop) => throttle(hop)).then((response) => robotsParser(response.url.href, response.body)).catch((err: unknown) => {
        if (err instanceof WebsiteStatusError && [404, 410].includes(err.status)) return robotsParser(robotsUrl.href, "");
        throw err;
      });
      policies.set(robotsUrl.origin, pending);
    }
    return pending;
  }

  async function fetchAllowed(url: URL) {
    return fetchPage(url, "GET", async (hop) => {
      const rules = await policy(hop);
      if (rules.isAllowed(hop.href, WEBSITE_CRAWLER) === false) throw new RobotsDenied();
      const delay = (rules.getCrawlDelay(WEBSITE_CRAWLER) ?? 0) * 1000;
      if (delay > 30_000) throw new RobotsDenied();
      await throttle(hop, Math.max(1_250, delay));
    });
  }

  return async (place: OsmPlace, home: URL): Promise<{ verified: boolean; pages: Evidence[]; failed: string[] }> => {
    const first = await fetchAllowed(home).catch((err: unknown) => {
      if (err instanceof RobotsDenied || err instanceof WebsiteStatusError && [404, 410].includes(err.status)) return null;
      throw err;
    });
    if (!first || first.type !== "text/html") return { verified: false, pages: [], failed: [] };
    const doc = parseHtml(first.body);
    const siteName = [
      textOf(queryAll(doc, "title")),
      attrOf(queryOne(doc, 'meta[property="og:site_name"]'), "content"),
      textOf(queryOne(doc, "h1")),
    ].join(" ");
    const name = identityText(place.name);
    const homepageText = readableText(first.body);
    /** Pages of this same site whose link matches. */
    const links = (pattern: RegExp) => {
      const found = new Map<string, URL>();
      for (const element of queryAll(doc, "a[href]")) {
        const href = attrOf(element, "href") ?? "";
        if (!pattern.test(`${href.replace(/[_-]/g, " ")} ${textOf(element)}`)) continue;
        try {
          const url = httpsUrl(new URL(href, first.url).href);
          url.hash = "";
          if (websiteHost(url) === websiteHost(first.url) && url.href !== first.url.href) found.set(url.href, url);
        } catch {
          // Ignore unsupported links.
        }
      }
      return [...found.values()];
    };
    if (name.length < 5 || !identityText(siteName).includes(name)) return { verified: false, pages: [], failed: [] };
    // The street or phone number is often only on a contact page.
    let located = provesLocation(homepageText, place);
    for (const url of located ? [] : links(contactPath).slice(0, 2)) {
      const page = await fetchAllowed(url).catch(() => null);
      located = page?.type === "text/html" && provesLocation(readableText(page.body), place);
      if (located) break;
    }
    if (!located) return { verified: false, pages: [], failed: [] };
    const pages = [];
    const failed = [];
    const extract = (html: string) => {
      const pageDoc = parseHtml(html);
      removeElements(pageDoc, "script, style, template, noscript, [hidden], [aria-hidden=true], nav, footer");
      appendSpace(pageDoc, "p, div, li, h1, h2, h3, br, section");
      return cleanText(textOf(bodyOf(pageDoc)));
    };
    const ownText = extract(first.body);
    if (offerText.test(ownText)) pages.push({ url: first.url.href, text: ownText.slice(0, 20_000) });
    for (const url of links(offerPath).slice(0, 3)) {
      try {
        const page = await fetchAllowed(url);
        if (page.type !== "text/html") continue;
        const text = extract(page.body);
        if (offerText.test(text) || /\$\s*\d/.test(text)) pages.push({ url: page.url.href, text: text.slice(0, 20_000) });
      } catch (err) {
        if (!(err instanceof RobotsDenied) && !(err instanceof WebsiteStatusError && [404, 410].includes(err.status))) {
          failed.push(url.href);
        }
      }
    }
    return { verified: true, pages, failed };
  };
}
