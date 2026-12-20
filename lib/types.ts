/**
 * Shared types used by both the server routes and the client UI.
 * Nothing in here may import server-only code.
 */

import type { PlaceFeature } from "@/lib/features";

export type CategoryId =
  | "all"
  | "pharmacies"
  | "hospitals"
  | "doctors"
  | "restaurants"
  | "cafes"
  | "groceries"
  | "salons"
  | "retail"
  | "services";

export type TownId =
  | "essex"
  | "livingston"
  | "millburn"
  | "west-orange"
  | "roseland"
  | "maplewood";

/** 1 = $, 2 = $$, 3 = $$$, 4 = $$$$ */
export type PriceLevel = 1 | 2 | 3 | 4;

/** 0 means "any rating". */
export type MinRating = 0 | 3.5 | 4 | 4.5;

export type SortKey = "rating" | "reviews" | "name" | "distance";

/** Filters that change what we ask Google for (a change triggers a new search). */
export interface SearchFilters {
  /** Free text left over after the natural-language parser pulls out filters. */
  keyword: string;
  category: CategoryId;
  town: TownId;
  minRating: MinRating;
  openNow: boolean;
  priceLevels: PriceLevel[];
}

/** Filters applied instantly on the client to already-fetched results. */
export interface ViewOptions {
  showChains: boolean;
  hasOffers: boolean;
  sort: SortKey;
  visit?: string;
}

export interface LatLng {
  lat: number;
  lng: number;
}

export interface Bounds {
  low: LatLng; // south-west corner
  high: LatLng; // north-east corner
}

export interface Offer {
  title: string;
  description: string;
  /** ISO 8601 timestamp. Offers past this moment are never shown. */
  expiresAt: string | null;
  sourceUrl?: string;
  verifiedAt?: string;
  eligibility?: string;
  locations?: string;
  code?: string;
  /** True for the fake sample offers shipped with the repo. */
  sample?: boolean;
  /** Posted by the business's registered owner from their account. */
  fromOwner?: boolean;
}

export interface AuthorAttribution {
  displayName: string;
  uri?: string;
}

export interface PlacePhoto {
  /** Google Places photo resource name, or the URL for a directly linked image. */
  name: string;
  imageUrl?: string;
  widthPx?: number;
  heightPx?: number;
  attributions: AuthorAttribution[];
}

export interface OpenState {
  openNow: boolean | null;
  /** ISO timestamp of the next open / close transition, when Google provides it. */
  nextChange: string | null;
}

/** Everything /api/search needs. `freeOnly` skips Google (e.g. its map failed). */
export type SearchQuery = SearchFilters &
  ViewOptions & {
    freeOnly: boolean;
    /** Where the visitor is (rounded to ~100 m). Only used when sorting by distance, and never put in a web address. */
    near?: LatLng;
  };

/**
 * Where listings came from. It also decides the map: Google data is only ever
 * shown on a Google map; the free sources use the free map.
 */
export type DataSource = "google" | "osm" | "demo";

/** What a result card needs. Returned by /api/search. */
export interface PlaceSummary {
  id: string;
  name: string;
  /** Short address, e.g. "12 Main St, Millburn". */
  address: string;
  fullAddress: string;
  location: LatLng;
  rating: number | null;
  reviewCount: number;
  priceLevel: PriceLevel | null;
  /** Our category, derived from the place's Google types. */
  categoryId: CategoryId | null;
  /** Google's human-readable primary type, e.g. "Pizza restaurant". */
  typeLabel: string | null;
  /** Town / locality for display, e.g. "Short Hills". */
  locality: string | null;
  open: OpenState;
  phone: string | null;
  website: string | null;
  mapsUrl: string | null;
  /** Source for listings verified independently of the map dataset. */
  listingSourceUrl?: string;
  photo: PlacePhoto | null;
  logo?: PlacePhoto;
  isChain: boolean;
  offer: Offer | null;
  temporarilyClosed: boolean;
  /**
   * Whether this listing may invite someone to set up a free website. Decided by
   * the server; anything but `true` means no invitation.
   */
  canOfferSiteCreation?: boolean;
}

/** What the detail sheet needs. Returned by /api/place/[id]. */
export interface PlaceDetails extends PlaceSummary {
  offers?: Offer[];
  /** Practical facts the listing states (access, dogs, takeout…). Missing or empty when it states none. */
  features?: PlaceFeature[];
  photos: PlacePhoto[];
  summary: string | null;
  /** Lines like "Monday: 9:00 AM – 5:00 PM". Index 0 is Monday. */
  hours: string[] | null;
  /** Hours exactly as listed, when too complex to break down by day. */
  hoursText?: string | null;
}

export interface SearchResponse {
  places: PlaceSummary[];
  nextCursor: string | null;
  source: DataSource;
  /** All matches including later pages; null when the source can't tell. */
  total: number | null;
  /** Matches left out by the view options. */
  hiddenChains: number;
  hiddenNoOffer: number;
  /** Sub-searches that failed while others succeeded (partial results). */
  partial: boolean;
  /** Set when Google was configured but free listings are shown instead. */
  fallback: ApiErrorCode | null;
}

export interface PlaceResponse {
  place: PlaceDetails;
  source: DataSource;
}

export type ApiErrorCode =
  | "MISSING_API_KEY"
  | "QUOTA_EXCEEDED"
  | "PERMISSION_DENIED"
  | "INVALID_REQUEST"
  | "NOT_FOUND"
  | "RATE_LIMITED"
  | "UPSTREAM_ERROR"
  | "NETWORK_ERROR"
  // Free website builder
  | "UNAUTHORIZED"
  /** The listing is managed from its owner account: sign in there. */
  | "OWNER_SIGN_IN"
  | "CHOOSE_BUSINESS"
  | "FORBIDDEN"
  | "VALIDATION_FAILED"
  | "PAYLOAD_TOO_LARGE"
  | "UNSUPPORTED_MEDIA"
  | "CONFLICT"
  | "AI_NOT_CONFIGURED"
  | "AI_UNAVAILABLE"
  | "CHECKS_FAILED"
  // Owner account sign-in
  | "CODE_INCORRECT"
  | "CODE_EXPIRED"
  | "CODE_LOCKED"
  | "REAUTH_REQUIRED"
  | "REVIEW_PENDING";

export interface ApiErrorBody {
  error: {
    code: ApiErrorCode;
    message: string;
    /** Which fields failed validation (names and rules only, never the values sent). */
    fields?: { path: string; message: string }[];
  };
}
