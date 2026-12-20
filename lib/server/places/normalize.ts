import "server-only";

import { classifyPlace } from "@/config/categories";
import { isChainName } from "@/config/chains";
import type { RawPlace } from "@/lib/server/places/google";
import type { Offer, PlaceDetails, PlacePhoto, PlaceSummary, PriceLevel } from "@/lib/types";

/** Normalized place plus the fields we only need on the server for filtering. */
export interface InternalPlace
  extends Omit<PlaceDetails, "isChain" | "offer" | "categoryId"> {
  types: string[];
  primaryType: string | null;
  postalCode: string | null;
  county: string | null;
  businessStatus: string | null;
}

const PRICE_LEVELS: Record<string, PriceLevel> = {
  PRICE_LEVEL_INEXPENSIVE: 1,
  PRICE_LEVEL_MODERATE: 2,
  PRICE_LEVEL_EXPENSIVE: 3,
  PRICE_LEVEL_VERY_EXPENSIVE: 4,
};

export const PRICE_LEVEL_ENUM: Record<PriceLevel, string> = {
  1: "PRICE_LEVEL_INEXPENSIVE",
  2: "PRICE_LEVEL_MODERATE",
  3: "PRICE_LEVEL_EXPENSIVE",
  4: "PRICE_LEVEL_VERY_EXPENSIVE",
};

function component(raw: RawPlace, type: string): string | null {
  return raw.addressComponents?.find((c) => c.types.includes(type))?.longText ?? null;
}

function normalizePhotos(raw: RawPlace): PlacePhoto[] {
  return (raw.photos ?? []).map((p) => ({
    name: p.name,
    widthPx: p.widthPx,
    heightPx: p.heightPx,
    attributions: (p.authorAttributions ?? [])
      .filter((a) => a.displayName)
      .map((a) => ({ displayName: a.displayName as string, uri: a.uri })),
  }));
}

export function normalizePlace(raw: RawPlace): InternalPlace | null {
  if (!raw.id || !raw.location || !raw.displayName?.text) return null;
  const hours = raw.currentOpeningHours;
  const openNow = typeof hours?.openNow === "boolean" ? hours.openNow : null;
  const photos = normalizePhotos(raw);
  const shortAddress = raw.shortFormattedAddress ?? raw.formattedAddress ?? "";

  return {
    id: raw.id,
    name: raw.displayName.text,
    address: shortAddress,
    fullAddress: raw.formattedAddress ?? shortAddress,
    location: { lat: raw.location.latitude, lng: raw.location.longitude },
    rating: typeof raw.rating === "number" ? raw.rating : null,
    reviewCount: raw.userRatingCount ?? 0,
    priceLevel: raw.priceLevel ? (PRICE_LEVELS[raw.priceLevel] ?? null) : null,
    typeLabel: raw.primaryTypeDisplayName?.text ?? null,
    locality:
      component(raw, "locality") ?? component(raw, "sublocality") ?? component(raw, "postal_town"),
    open: {
      openNow,
      nextChange: (openNow ? hours?.nextCloseTime : hours?.nextOpenTime) ?? null,
    },
    phone: raw.nationalPhoneNumber ?? null,
    website: raw.websiteUri ?? null,
    mapsUrl: raw.googleMapsUri ?? null,
    photo: photos[0] ?? null,
    photos,
    summary: raw.editorialSummary?.text ?? null,
    hours: hours?.weekdayDescriptions ?? raw.regularOpeningHours?.weekdayDescriptions ?? null,
    temporarilyClosed: raw.businessStatus === "CLOSED_TEMPORARILY",
    types: raw.types ?? [],
    primaryType: raw.primaryType ?? null,
    postalCode: component(raw, "postal_code"),
    county: component(raw, "administrative_area_level_2"),
    businessStatus: raw.businessStatus ?? null,
  };
}

type OfferLookup = (placeId: string) => Offer | null;

export function toSummary(p: InternalPlace, offerFor: OfferLookup): PlaceSummary {
  return {
    id: p.id,
    name: p.name,
    address: p.address,
    fullAddress: p.fullAddress,
    location: p.location,
    rating: p.rating,
    reviewCount: p.reviewCount,
    priceLevel: p.priceLevel,
    categoryId: classifyPlace(p.primaryType, p.types, p.name),
    typeLabel: p.typeLabel,
    locality: p.locality,
    open: p.open,
    phone: p.phone,
    website: p.website,
    mapsUrl: p.mapsUrl,
    photo: p.photo,
    isChain: isChainName(p.name),
    offer: offerFor(p.id),
    temporarilyClosed: p.temporarilyClosed,
  };
}

export function toDetails(p: InternalPlace, offerFor: OfferLookup): PlaceDetails {
  return {
    ...toSummary(p, offerFor),
    photos: p.photos.slice(0, 8),
    summary: p.summary,
    features: p.features,
    hours: p.hours,
  };
}
