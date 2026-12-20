/**
 * What an operator can do about claims: see them, approve one, or release it so
 * the right person can claim the business. Used by `npm run claims`.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import type { SiteRecord } from "../../sites/schemas.ts";
import type { SiteStore } from "../sites/store.ts";
import type { Insights } from "./insights.ts";
import { hasOwner } from "./ownership.ts";

export interface ClaimRow {
  businessId: string;
  name: string | null;
  contact: string;
  status: SiteRecord["siteStatus"];
  approved: boolean;
  /** The contact is the phone or email already on the listing: a good sign it is really them. */
  matchesListing: boolean;
  claimedAt: string;
}

export async function listClaims(store: SiteStore): Promise<ClaimRow[]> {
  const held = (await store.list()).filter(hasOwner);
  const rows = await Promise.all(
    held.map(async (r) => ({
      businessId: r.businessId,
      name: (await store.getDraft(r.businessId))?.facts.businessName ?? null,
      contact: r.claimedBy!.masked,
      status: r.siteStatus,
      approved: r.approvedAt !== null,
      matchesListing: r.claimedBy!.matchesRecord,
      claimedAt: r.claimVerifiedAt!,
    })),
  );
  // Waiting ones first, oldest first.
  return rows.sort((a, b) => Number(a.approved) - Number(b.approved) || a.claimedAt.localeCompare(b.claimedAt));
}

async function claimed(store: SiteStore, businessId: string): Promise<SiteRecord> {
  const record = await store.get(businessId);
  if (!record?.claimedBy) throw new Error(`Nobody has claimed ${businessId}.`);
  return record;
}

export async function approveClaim(store: SiteStore, businessId: string, now = new Date()): Promise<void> {
  await claimed(store, businessId);
  await store.update(businessId, (r) => ({ ...r, approvedAt: now.toISOString() }));
}

/**
 * Takes the business away from its claimant: their website goes offline, and
 * their draft, photos, promotions, visitor counts and analytics data are
 * deleted, so the next claimant starts clean. A moderation block stays in place.
 *
 * This is the only thing that undoes "owner activated": the claimant was the
 * wrong one, and leaving it set would shut the real owner out.
 */
export async function releaseClaim(
  store: SiteStore,
  businessId: string,
  insights?: Insights,
  now = new Date(),
  analytics?: { remove: (businessId: string) => Promise<void> },
  sessions?: { destroyAll: (contactHash: string) => Promise<void> },
): Promise<void> {
  const record = await claimed(store, businessId);
  await store.update(businessId, (r) => ({
    ...r,
    siteStatus: "taken_down",
    siteSlug: null,
    siteHtmlPath: null,
    websiteUrl: null,
    claimedBy: null,
    claimVerifiedAt: null,
    approvedAt: null,
    ownerActivatedAt: null,
    promotions: [],
    publishedAt: null,
    takenDownAt: now.toISOString(),
    takenDownReason: r.takenDownReason === "moderation" ? "moderation" : "owner",
  }));
  // The old claimant is signed out everywhere, at once.
  if (record.claimedBy) await sessions?.destroyAll(record.claimedBy.contactHash);
  if (record.siteSlug) await store.removeHtml(record.siteSlug);
  await store.removeDraft(businessId);
  await store.removeAssets(businessId);
  await insights?.remove(businessId);
  await analytics?.remove(businessId);
}
