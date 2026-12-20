/**
 * "Owner activated": the permanent, server-side fact that a business's owner has
 * proved they hold its email, by signing up or signing in with a one-time code.
 * While it is set the public site never invites anyone to create a website for
 * the business, claim it or sign up for it. Logging out, a new device, a deleted
 * website or a restart don't change it. Only an operator releasing a wrong claim
 * clears it.
 *
 * Signing up sets it in the same record write as the claim (service.ts). Signing
 * in goes through `activateOwner`.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import type { SiteRecord } from "../../sites/schemas.ts";
import type { SiteStore } from "./store.ts";

/**
 * Once activated, the public claim form is closed and the owner comes back
 * through /account. Phone claims exist only in development and have no account
 * sign-in, so for them the same phone may still verify again.
 */
export const claimClosed = (record: SiteRecord | null | undefined): boolean =>
  Boolean(record?.ownerActivatedAt) && record!.claimedBy?.channel !== "phone";

/** The one wording for a listing that is closed to public setup. It says nothing about who holds it. */
export const OWNER_SIGN_IN_MESSAGE = "This listing is managed from its owner account. If it’s yours, sign in with your business email.";

/**
 * Activates every one of an owner's businesses, or none of them. Idempotent: a
 * business already activated keeps its first date. Sign-ins by the same owner
 * run one at a time, so two at once can't undo each other.
 */
export function activateOwner(store: SiteStore, ownerKey: string, businessIds: string[], owns: (record: SiteRecord) => boolean, at: string): Promise<void> {
  return store.serialize(`activate:${ownerKey}`, async () => {
    const changed: string[] = [];
    try {
      for (const businessId of businessIds) {
        const record = await store.get(businessId);
        if (!record || record.ownerActivatedAt || !owns(record)) continue;
        await store.update(businessId, (r) => {
          if (r.ownerActivatedAt || !owns(r)) return r;
          changed.push(businessId);
          return { ...r, ownerActivatedAt: at };
        });
      }
    } catch (err) {
      // A sign-in that fails leaves nothing half done: take back only what this attempt set.
      for (const businessId of changed) {
        await store.update(businessId, (r) => (r.ownerActivatedAt === at ? { ...r, ownerActivatedAt: null } : r)).catch(() => undefined);
      }
      throw err;
    }
  });
}
