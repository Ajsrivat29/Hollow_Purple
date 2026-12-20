/**
 * The rules that decide who holds a business (tenant) and what the public sees
 * of them. Every request asks them against the record as it is now.
 *
 * A business is registered to an email when someone proved control of that
 * inbox while claiming the listing. Only an HMAC of the address is stored.
 */
import type { SiteRecord } from "../../sites/schemas.ts";

/** Someone currently holds this business, and it isn't blocked by moderation. */
export function hasOwner(record: SiteRecord): boolean {
  return (
    record.claimedBy !== null &&
    record.claimVerifiedAt !== null &&
    record.siteStatus !== "none" &&
    !(record.siteStatus === "taken_down" && record.takenDownReason === "moderation")
  );
}

export function isRegisteredTo(record: SiteRecord, contactHash: string): boolean {
  return hasOwner(record) && record.claimedBy!.channel === "email" && record.claimedBy!.contactHash === contactHash;
}

/**
 * Where claim review is on, an operator has to approve a claim before the owner
 * can put anything new in front of the public.
 */
export const awaitsReview = (record: SiteRecord, claimReview: boolean) => claimReview && record.approvedAt === null;
