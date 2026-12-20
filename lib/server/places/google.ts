import "server-only";

import { PlacesApiError } from "@/lib/server/errors";

/**
 * Thin client for Google Places API (New). Every call sends an explicit field
 * mask so we only request (and pay for) the fields the UI shows.
 * Docs: https://developers.google.com/maps/documentation/places/web-service/op-overview
 */

const BASE = "https://places.googleapis.com/v1";
const TIMEOUT_MS = 10_000;

/** Fields shown on result cards. Text Search Enterprise SKU (rating, hours, phone, website). */
const CARD_FIELDS = [
  "id",
  "displayName",
  "formattedAddress",
  "shortFormattedAddress",
  "addressComponents",
  "location",
  "types",
  "primaryType",
  "primaryTypeDisplayName",
  "rating",
  "userRatingCount",
  "priceLevel",
  "currentOpeningHours",
  "nationalPhoneNumber",
  "websiteUri",
  "googleMapsUri",
  "photos",
  "businessStatus",
];

export const TEXT_SEARCH_FIELD_MASK = [...CARD_FIELDS.map((f) => `places.${f}`), "nextPageToken"].join(",");
export const NEARBY_SEARCH_FIELD_MASK = CARD_FIELDS.map((f) => `places.${f}`).join(",");
/** Detail sheet adds the editorial summary (Atmosphere) and regular hours. */
export const DETAILS_FIELD_MASK = [...CARD_FIELDS, "regularOpeningHours", "editorialSummary"].join(",");

const PLACEHOLDER_KEYS = new Set(["", "your-server-key-here", "YOUR_API_KEY"]);

export function getServerApiKey(): string | null {
  const key = process.env.GOOGLE_MAPS_API_KEY?.trim() ?? "";
  return PLACEHOLDER_KEYS.has(key) ? null : key;
}

export function isDemoMode(): boolean {
  const v = process.env.PLACES_DEMO_MODE?.trim().toLowerCase();
  return v === "true" || v === "1";
}

function requireKey(): string {
  const key = getServerApiKey();
  if (!key) {
    throw new PlacesApiError(
      "MISSING_API_KEY",
      "The Google Maps API key isn't configured. Add GOOGLE_MAPS_API_KEY to .env.",
      503,
    );
  }
  return key;
}

interface GoogleErrorBody {
  error?: {
    code?: number;
    message?: string;
    status?: string;
    details?: { reason?: string }[];
  };
}

function toPlacesError(httpStatus: number, body: GoogleErrorBody | null): PlacesApiError {
  const status = body?.error?.status ?? "";
  const detail = body?.error?.message;
  const reasons = (body?.error?.details ?? []).map((d) => d.reason ?? "");

  if (reasons.includes("API_KEY_INVALID") || /api key not valid/i.test(detail ?? "")) {
    return new PlacesApiError("PERMISSION_DENIED", "Google rejected the API key — it looks invalid.", 502, detail);
  }
  if (httpStatus === 429 || status === "RESOURCE_EXHAUSTED") {
    return new PlacesApiError(
      "QUOTA_EXCEEDED",
      "We've reached the Google Places usage limit for now. Please try again later.",
      429,
      detail,
    );
  }
  if (httpStatus === 403 || status === "PERMISSION_DENIED") {
    return new PlacesApiError(
      "PERMISSION_DENIED",
      "Google denied the request. Check that Places API (New) is enabled, billing is active, and the key's restrictions allow it.",
      502,
      detail,
    );
  }
  if (httpStatus === 404 || status === "NOT_FOUND") {
    return new PlacesApiError("NOT_FOUND", "That place could not be found.", 404, detail);
  }
  if (httpStatus === 400 || status === "INVALID_ARGUMENT") {
    return new PlacesApiError("INVALID_REQUEST", "Google couldn't process that search.", 400, detail);
  }
  return new PlacesApiError("UPSTREAM_ERROR", "Google Places is having trouble right now.", 502, detail);
}

async function call<T>(url: string, init: RequestInit & { fieldMask?: string }): Promise<T> {
  const key = requireKey();
  const headers: Record<string, string> = { "X-Goog-Api-Key": key };
  if (init.fieldMask) headers["X-Goog-FieldMask"] = init.fieldMask;
  if (init.body) headers["Content-Type"] = "application/json";

  let res: Response;
  try {
    res = await fetch(url, {
      method: init.method ?? "GET",
      body: init.body,
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new PlacesApiError(
      "NETWORK_ERROR",
      "Couldn't reach Google Places. Check your connection and try again.",
      504,
      err instanceof Error ? err.message : String(err),
    );
  }

  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as GoogleErrorBody | null;
    throw toPlacesError(res.status, body);
  }
  return (await res.json()) as T;
}

// ---- Request / response shapes (only what we use) ----------------------------

export interface RawLatLng {
  latitude: number;
  longitude: number;
}

export interface RawPlace {
  id: string;
  displayName?: { text: string };
  formattedAddress?: string;
  shortFormattedAddress?: string;
  addressComponents?: { longText: string; shortText: string; types: string[] }[];
  location?: RawLatLng;
  types?: string[];
  primaryType?: string;
  primaryTypeDisplayName?: { text: string };
  rating?: number;
  userRatingCount?: number;
  priceLevel?: string;
  currentOpeningHours?: {
    openNow?: boolean;
    nextOpenTime?: string;
    nextCloseTime?: string;
    weekdayDescriptions?: string[];
  };
  regularOpeningHours?: { weekdayDescriptions?: string[] };
  nationalPhoneNumber?: string;
  websiteUri?: string;
  googleMapsUri?: string;
  photos?: {
    name: string;
    widthPx?: number;
    heightPx?: number;
    authorAttributions?: { displayName?: string; uri?: string }[];
  }[];
  businessStatus?: string;
  editorialSummary?: { text?: string };
}

export interface TextSearchBody {
  textQuery: string;
  includedType?: string;
  locationRestriction?: { rectangle: { low: RawLatLng; high: RawLatLng } };
  minRating?: number;
  openNow?: boolean;
  priceLevels?: string[];
  pageSize?: number;
  pageToken?: string;
  languageCode?: string;
  regionCode?: string;
}

export interface NearbySearchBody {
  includedTypes: string[];
  locationRestriction: { circle: { center: RawLatLng; radius: number } };
  maxResultCount?: number;
  rankPreference?: "POPULARITY" | "DISTANCE";
  languageCode?: string;
  regionCode?: string;
}

export async function textSearch(body: TextSearchBody) {
  return call<{ places?: RawPlace[]; nextPageToken?: string }>(`${BASE}/places:searchText`, {
    method: "POST",
    body: JSON.stringify(body),
    fieldMask: TEXT_SEARCH_FIELD_MASK,
  });
}

export async function nearbySearch(body: NearbySearchBody) {
  return call<{ places?: RawPlace[] }>(`${BASE}/places:searchNearby`, {
    method: "POST",
    body: JSON.stringify(body),
    fieldMask: NEARBY_SEARCH_FIELD_MASK,
  });
}

export async function placeDetails(placeId: string) {
  return call<RawPlace>(`${BASE}/places/${encodeURIComponent(placeId)}?languageCode=en&regionCode=us`, {
    fieldMask: DETAILS_FIELD_MASK,
  });
}

/** Resolves a photo resource name to a short-lived, key-free image URL. */
export async function photoUri(photoName: string, maxWidthPx: number): Promise<string> {
  const qs = new URLSearchParams({ maxWidthPx: String(maxWidthPx), skipHttpRedirect: "true" });
  const res = await call<{ photoUri?: string }>(`${BASE}/${photoName}/media?${qs}`, {});
  if (!res.photoUri) throw new PlacesApiError("NOT_FOUND", "Photo unavailable.", 404);
  return res.photoUri;
}
