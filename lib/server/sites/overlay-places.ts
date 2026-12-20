import { withSite } from "../../sites/overlay.ts";
import { getRuntime } from "./runtime.ts";

/**
 * Lays each business's free website over a list of listings: a published one
 * becomes the listing's `website`, and `canOfferSiteCreation` says whether the
 * cards may invite someone to set one up. If anything here fails, the listings
 * come back unchanged, with no invitation: the site builder must never be able
 * to break search.
 */
export async function withSites<T extends { id: string; website: string | null }>(
  items: T[],
): Promise<(T & { canOfferSiteCreation?: boolean })[]> {
  try {
    const records = await getRuntime().service.records(items.map((p) => p.id));
    return items.map((item) => withSite(item, records.get(item.id)));
  } catch (err) {
    console.warn("[sites] could not read site status:", (err as Error).name);
    return items;
  }
}
