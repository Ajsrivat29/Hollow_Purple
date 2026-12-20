/** The user dashboard's list of business websites. Pure and safe for the browser. */
import { z } from "zod";

import { TOWNS } from "../config/towns.ts";
import type { PlaceSummary, TownId } from "./types.ts";

export const WEBSITE_PAGE_SIZE = 24;

export interface BusinessSite {
  id: string;
  name: string;
  type: string | null;
  town: string | null;
  url: string;
  /** Built with the free website builder here. */
  madeHere: boolean;
}

export interface WebsiteList {
  sites: BusinessSite[];
  total: number;
  nextOffset: number | null;
}

export const websiteQuerySchema = z.object({
  q: z
    .string()
    .transform((s) => s.trim().slice(0, 80))
    .catch(""),
  town: z.enum(TOWNS.map((t) => t.id) as [TownId, ...TownId[]]).catch("essex"),
  offset: z.coerce.number().int().min(0).max(100_000).catch(0),
});
export type WebsiteQuery = z.infer<typeof websiteQuerySchema>;

/** Listings that have a website, ones made here first, then by name. Only web addresses get through. */
export function pageOfSites(places: Pick<PlaceSummary, "id" | "name" | "typeLabel" | "locality" | "website">[], offset: number): WebsiteList {
  const all = places
    .flatMap((p) => {
      const url = p.website;
      if (!url || !/^(https?:\/\/|\/b\/)/i.test(url)) return [];
      return [{ id: p.id, name: p.name, type: p.typeLabel, town: p.locality, url, madeHere: url.startsWith("/b/") }];
    })
    .sort((a, b) => Number(b.madeHere) - Number(a.madeHere) || a.name.localeCompare(b.name));
  const end = offset + WEBSITE_PAGE_SIZE;
  return { sites: all.slice(offset, end), total: all.length, nextOffset: end < all.length ? end : null };
}
