import type { BusinessCategory } from "../../config/business-categories.ts";
import type { SiteFields } from "../../lib/sites/schemas.ts";

/**
 * One record of data/businesses.json.
 *
 * `SiteFields` (websiteUrl, siteStatus, siteSlug, siteHtmlPath, claimedBy,
 * claimVerifiedAt, optOut) are all optional and are NOT written by the data
 * pipeline: they live in the site store and are laid over the business at
 * read time (lib/sites/overlay.ts), so rebuilding this file never loses them.
 */
export interface Business extends SiteFields {
  id: string;
  name: string;
  category: BusinessCategory;
  /** Human label such as "Italian restaurant". */
  subcategory: string | null;
  /** Street line only, e.g. "12 Main St". */
  address: string | null;
  zip: string | null;
  /** Municipality slug from config/essex-municipalities.ts. */
  town: string | null;
  lat: number;
  lng: number;
  phone: string | null;
  website: string | null;
  /** OpenStreetMap `opening_hours` syntax. */
  hours: string | null;
  /** The source the record came from first. */
  source: "osm" | "google" | "yelp" | "submission";
  /** Every source that contributed to the merged record. */
  sources: string[];
  /** True once a second source or the owner has confirmed the listing. */
  verified: boolean;
  needsReview: boolean;
  reviewReasons: string[];
  osmUrl?: string;
  /** Ids of duplicate records folded into this one. */
  mergedIds?: string[];
}

export interface BuildReport {
  builtAt: string;
  osmDataTimestamp: string | null;
  rawFiles: string[];
  rawElements: number;
  dropped: Record<string, number>;
  mergedDuplicates: number;
  kept: number;
  missingTownBoundaries: string[];
  possibleChains: { name: string; count: number }[];
}
