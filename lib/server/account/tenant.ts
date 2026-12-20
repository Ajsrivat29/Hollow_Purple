/**
 * Whose data a signed-in owner may touch. Every owner route gets its business
 * from here: from the server-side session and the records as they are now,
 * never from anything the browser sent.
 *
 * `openTenant` is the scoped door to one business's data. It asks again who
 * holds the business before every read and write, so a route that forgot a
 * check, or an email that changed halfway through a request, still leaks nothing.
 */
import type { SiteDraft, SiteRecord } from "../../sites/schemas.ts";
import type { SiteStore } from "../sites/store.ts";
import { isRegisteredTo } from "./ownership.ts";

/** The businesses registered to this key, in a stable order. */
export async function ownedBy(store: SiteStore, ownerKey: string): Promise<SiteRecord[]> {
  return (await store.list()).filter((r) => isRegisteredTo(r, ownerKey)).sort((a, b) => a.businessId.localeCompare(b.businessId));
}

/**
 * The one business a session is working on: the one it chose, if still theirs,
 * or their only one. Null for a user, and for an owner of several who hasn't chosen.
 */
export function activeBusiness(owned: SiteRecord[], chosen: string | null | undefined): SiteRecord | null {
  return owned.find((r) => r.businessId === chosen) ?? (owned.length === 1 ? owned[0] : null);
}

export function openTenant(store: SiteStore, businessId: string, holds: (record: SiteRecord) => boolean, refuse: () => Error) {
  async function record(): Promise<SiteRecord> {
    const current = await store.get(businessId);
    if (!current || !holds(current)) throw refuse();
    return current;
  }
  const checked = async <T>(fn: () => Promise<T>): Promise<T> => {
    await record();
    return fn();
  };
  return {
    businessId,
    record,
    update: (change: (r: SiteRecord) => SiteRecord) =>
      store.update(businessId, (r) => {
        if (!holds(r)) throw refuse();
        return change(r);
      }),
    getDraft: () => checked(() => store.getDraft(businessId)),
    putDraft: (draft: SiteDraft) => checked(() => store.putDraft(businessId, draft)),
    getPreviousDraft: () => checked(() => store.getPreviousDraft(businessId)),
    putPreviousDraft: (draft: SiteDraft | null) => checked(() => store.putPreviousDraft(businessId, draft)),
    getAsset: (file: string) => checked(() => store.getAsset(businessId, file)),
    putAsset: (bytes: Buffer, ext: Parameters<SiteStore["putAsset"]>[2]) => checked(() => store.putAsset(businessId, bytes, ext)),
    putHtml: (slug: string, html: string) => checked(() => store.putHtml(slug, html)),
  };
}

export type Tenant = ReturnType<typeof openTenant>;
