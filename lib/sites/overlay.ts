/**
 * Pure helpers that join a business with its site record. Safe for the browser.
 *
 * The site store is separate from data/businesses.json on purpose: rebuilding
 * the dataset (npm run data:build) rewrites that file, and a claimed or
 * published site must survive it. Everything here is "read the business,
 * lay the site on top", never "edit the business".
 */
import { SITE_ID, type SiteFields, type SiteRecord } from "./schemas.ts";

/** Statuses whose page may be requested at /b/<slug>. */
export function isPubliclyServed(status: SiteRecord["siteStatus"]): boolean {
  return status === "published" || status === "draft";
}

/** The spec's extra business fields, derived from a record. */
export function siteFieldsFor(record: SiteRecord | null | undefined): SiteFields {
  if (!record) return { siteStatus: "none", websiteUrl: null, siteSlug: null, siteHtmlPath: null, claimedBy: null, claimVerifiedAt: null, optOut: false };
  return {
    siteStatus: record.siteStatus,
    websiteUrl: record.websiteUrl,
    siteSlug: record.siteSlug,
    siteHtmlPath: record.siteHtmlPath,
    claimedBy: record.claimedBy,
    claimVerifiedAt: record.claimVerifiedAt,
    optOut: record.optOut,
  };
}

/**
 * Whether the public site may invite someone to set up a website for this
 * business: never once its owner has activated it, and never while it has any
 * website, its own or one here. `business` is the listing as the data source has it.
 */
export function canOfferSiteCreation(business: { id: string; website: string | null }, record: SiteRecord | null | undefined): boolean {
  if (!SITE_ID.test(business.id) || business.website) return false;
  return !record || (!record.ownerActivatedAt && record.websiteStatus === "none");
}

/**
 * Lays a site on a business for the public. Returns a new object; the input is
 * untouched. A published site becomes the business's `website`; a draft does
 * not, so nothing is advertised as the business's own site until the owner
 * publishes it. The one other thing added is `canOfferSiteCreation`: nothing
 * about claims, owners or accounts leaves the server.
 */
export function withSite<T extends { id: string; website: string | null }>(
  business: T,
  record: SiteRecord | null | undefined,
): T & { canOfferSiteCreation: boolean } {
  const website = record?.siteStatus === "published" && record.siteSlug ? `/b/${record.siteSlug}` : business.website;
  return { ...business, website, canOfferSiteCreation: canOfferSiteCreation(business, record) };
}

/* ──────────────────────────────── slugs ──────────────────────────────── */

const RESERVED = new Set(["api", "b", "build", "admin", "new", "assets", "static", "www", "essex"]);

export function slugify(name: string, maxLength = 40): string {
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength)
    .replace(/-+$/g, "");
  return base || "business";
}

/**
 * "Joe's Pizza & Subs" → "joes-pizza-and-subs-k3x9". The short suffix keeps two
 * shops with the same name apart and keeps slugs hard to guess.
 */
export function makeSlug(name: string, isTaken: (slug: string) => boolean, random: () => number = Math.random): string {
  const base = slugify(name);
  for (let i = 0; i < 20; i++) {
    const suffix = Math.floor(random() * 36 ** 4)
      .toString(36)
      .padStart(4, "0");
    const slug = `${base}-${suffix}`;
    if (!RESERVED.has(slug) && !isTaken(slug)) return slug;
  }
  throw new Error("could not find a free slug");
}
