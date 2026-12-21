import { classifyPlace } from "@/config/osm-categories";
import { isChainName } from "@/config/chains";
import { ESSEX_COUNTY_NAME, TOWNS } from "@/config/towns";
import businessLogos from "@/data/business-logos.json";
import businessPhotos from "@/data/business-photos.json";
import { distanceMeters } from "@/lib/distance";
import { featureWords, osmFeatures, type PlaceFeature } from "@/lib/features";
import { openStateAt, parseOpeningHours, weekdayLines, type Schedule } from "@/lib/opening-hours";
import { inArea, makeArea, type Area } from "@/lib/server/places/geo";
import { buildSearchText, normalizeText } from "@/lib/server/places/text";
import { stripTrackingParams } from "@/lib/server/places/url-clean";
import type { LatLng, Offer, PlaceDetails, PlacePhoto, PlaceSummary, TownId } from "@/lib/types";

/** A business as the server keeps it: display fields plus what filtering needs. */
export interface OsmPlace {
  id: string;
  name: string;
  address: string;
  fullAddress: string;
  location: LatLng;
  /** "key=value" map tags, most descriptive first. */
  types: string[];
  typeLabel: string | null;
  locality: string | null;
  /** Supported towns this place is inside (never includes "essex"). */
  towns: TownId[];
  schedule: Schedule | null;
  hoursText: string | null;
  phone: string | null;
  website: string | null;
  photo?: PlacePhoto;
  mapsUrl: string | null;
  listingSourceUrl?: string;
  summary: string | null;
  isChain: boolean;
  /** Practical facts volunteers tagged (access, dogs, diet…). Only what the tags state. */
  features?: PlaceFeature[];
  /** Lowercase words the keyword search matches against. */
  searchText: string;
}

export interface OsmElement {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
  /** Present on boundary relations only. */
  members?: { type: string; geometry?: ({ lat: number; lon: number } | null)[] }[];
}

type Tags = Partial<Record<string, string>>;

export interface LocalListing {
  id: string;
  location: LatLng;
  sourceUrl: string;
  tags: Tags;
  replaces?: { id: string; name: string };
}

type BusinessImages = Readonly<Record<string, { name: string; imageUrl: string; sourceUrl: string }>>;
const photosById: BusinessImages = businessPhotos;
const logosById: BusinessImages = businessLogos;

/** Order matters: the first tag decides the category when several apply. */
const TYPE_KEYS = ["cuisine", "amenity", "shop", "healthcare", "craft", "office", "beauty"];

const LABELS: Record<string, string> = {
  "amenity=pharmacy": "Pharmacy",
  "amenity=doctors": "Doctor’s office",
  "amenity=dentist": "Dentist",
  "amenity=clinic": "Clinic",
  "amenity=hospital": "Hospital",
  "amenity=veterinary": "Veterinarian",
  "amenity=restaurant": "Restaurant",
  "amenity=fast_food": "Fast food",
  "amenity=cafe": "Café",
  "amenity=pub": "Pub",
  "amenity=ice_cream": "Ice cream shop",
  "amenity=marketplace": "Market",
  "amenity=childcare": "Child care",
  "shop=hairdresser": "Hair salon",
  "shop=beauty": "Beauty salon",
  "shop=massage": "Massage",
  "shop=tattoo": "Tattoo studio",
  "shop=nails": "Nail salon",
  "shop=alcohol": "Liquor store",
  "shop=wine": "Wine shop",
  "shop=clothes": "Clothing store",
  "shop=deli": "Deli",
  "shop=bakery": "Bakery",
  "shop=supermarket": "Supermarket",
  "shop=convenience": "Convenience store",
  "shop=greengrocer": "Greengrocer",
  "shop=butcher": "Butcher",
  "shop=seafood": "Fish market",
  "shop=florist": "Florist",
  "shop=optician": "Optician",
  "shop=laundry": "Laundry",
  "shop=dry_cleaning": "Dry cleaner",
  "shop=tailor": "Tailor",
  "shop=car_repair": "Auto repair",
  "shop=car": "Car dealer",
  "shop=books": "Bookstore",
  "shop=gift": "Gift shop",
  "shop=jewelry": "Jewelry store",
  "shop=toys": "Toy store",
  "shop=shoes": "Shoe store",
  "shop=mobile_phone": "Phone store",
  "office=estate_agent": "Real estate agency",
  "office=insurance": "Insurance agency",
  "office=lawyer": "Law office",
  "office=accountant": "Accountant",
  "office=tax_advisor": "Tax advisor",
  "shop=chemist": "Drugstore",
  "shop=variety_store": "Variety store",
  "shop=department_store": "Department store",
  "shop=furniture": "Furniture store",
  "shop=hardware": "Hardware store",
  "shop=doityourself": "Home improvement store",
  "shop=electronics": "Electronics store",
  "shop=sports": "Sporting goods store",
  "shop=pet": "Pet store",
  "shop=cosmetics": "Cosmetics store",
  "shop=car_parts": "Auto parts store",
  "shop=tyres": "Tire shop",
  "shop=bed": "Mattress store",
  "shop=paint": "Paint store",
  "shop=kitchen": "Kitchen store",
  "shop=party": "Party supply store",
  "shop=e-cigarette": "Vape shop",
  "shop=money_lender": "Money lender",
  "shop=mall": "Mall",
};

/** Food places whose cuisine reads better than "<cuisine> restaurant". */
const CUISINE_LABELS: Record<string, string> = {
  bagel: "Bagel shop",
  bubble_tea: "Bubble tea shop",
  coffee_shop: "Coffee shop",
  deli: "Deli",
  diner: "Diner",
  donut: "Donut shop",
  ice_cream: "Ice cream shop",
  juice: "Juice shop",
  sandwich: "Sandwich shop",
  steak_house: "Steakhouse",
  regional: "Restaurant",
};

const words = (value: string) => value.replace(/_/g, " ").trim();
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const firstValue = (value: string | undefined) => value?.split(";")[0].trim() || undefined;

function typeLabel(tags: Tags): string | null {
  const cuisine = firstValue(tags.cuisine);
  if (cuisine && ["restaurant", "fast_food", "cafe"].includes(tags.amenity ?? "")) {
    if (CUISINE_LABELS[cuisine]) return CUISINE_LABELS[cuisine];
    if (tags.amenity === "restaurant") return `${capitalize(words(cuisine))} restaurant`;
  }
  for (const key of ["amenity", "shop", "healthcare", "craft", "office"]) {
    const value = firstValue(tags[key]);
    if (!value || value === "yes") continue;
    const known = LABELS[`${key}=${value}`];
    if (known) return known;
    const text = capitalize(words(value));
    return key === "shop" && !/(?:shop|store)$/i.test(text) ? `${text} shop` : text;
  }
  return tags.shop ? "Shop" : null;
}

function placeTypes(tags: Tags): string[] {
  return TYPE_KEYS.flatMap((key) =>
    (tags[key] ?? "")
      .split(";")
      .map((v) => v.trim().toLowerCase())
      .filter(Boolean)
      .map((v) => `${key}=${v}`),
  );
}

/**
 * Anyone can edit map data, so only plain web links get through (no
 * "javascript:" and friends). Bare domains get https.
 */
export function safeWebUrl(raw: string | undefined): string | null {
  const value = firstValue(raw);
  if (!value) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`;
  try {
    const url = new URL(withScheme);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || !url.hostname.includes(".")) return null;
    stripTrackingParams(url);
    return url.href;
  } catch {
    return null;
  }
}

function taggedPhoto(raw: string | undefined): PlacePhoto | undefined {
  const url = safeWebUrl(raw);
  if (!url) return undefined;
  const image = new URL(url);
  if (image.protocol !== "https:" || image.username || image.password || image.port ||
    !/\.(?:avif|gif|jpe?g|png|webp)$/i.test(image.pathname) ||
    /qr(?:%20|[-_])?code|placeholder/i.test(image.pathname)) return undefined;

  return { name: url, imageUrl: url, attributions: [{ displayName: "Image source", uri: url }] };
}

function businessImage(images: BusinessImages, id: string, name: string): PlacePhoto | undefined {
  const photo = images[id];
  if (!photo || photo.name !== name) return undefined;
  return {
    name: photo.imageUrl,
    imageUrl: photo.imageUrl,
    attributions: [{ displayName: "Business website", uri: photo.sourceUrl }],
  };
}

/** "+1 973-555-0101" → "(973) 555-0101". Other formats are shown as listed. */
export function formatPhone(raw: string | undefined): string | null {
  const value = firstValue(raw);
  if (!value || !/\d{3}/.test(value)) return null;
  const digits = value.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return digits.length === 10 ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : value;
}

const SUPPORTED_TOWNS = TOWNS.filter((t) => t.id !== "essex");

function townsFor(location: LatLng, tags: Tags, areas: Area[]): TownId[] {
  return SUPPORTED_TOWNS.filter((town) => {
    const boundaries = areas.filter((a) => town.osmNames.includes(a.name));
    if (boundaries.length) return boundaries.some((a) => inArea(location, a));
    // Boundary missing from the download: fall back to the mailing address.
    return (
      town.zips.includes(tags["addr:postcode"]?.slice(0, 5) ?? "") ||
      town.localities.includes(tags["addr:city"] ?? "")
    );
  }).map((t) => t.id);
}

function normalizePlace(id: string, location: LatLng, tags: Tags, mapsUrl: string, municipalities: Area[], county: Area): OsmPlace | null {
  const name = tags.name?.trim();
  if (!name || !Number.isFinite(location.lat) || !Number.isFinite(location.lng)) return null;
  if (tags.shop === "vacant" || tags.shop === "no") return null;
  if (!inArea(location, county)) return null;

  const types = placeTypes(tags);
  const label = typeLabel(tags);
  const locality = tags["addr:city"]?.trim() || municipalities.find((a) => inArea(location, a))?.name || null;
  const street = [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" ");
  const hasStreet = !!tags["addr:street"];
  const stateZip = ["NJ", tags["addr:postcode"]].filter(Boolean).join(" ");
  const hoursText = tags.opening_hours?.trim() || null;
  const isChain = isChainName(name) || !!tags["brand:wikidata"];
  const features = osmFeatures(tags);

  return {
    id,
    name,
    address: [hasStreet ? street : null, locality].filter(Boolean).join(", ") || ESSEX_COUNTY_NAME,
    fullAddress: [hasStreet ? street : null, locality, stateZip].filter(Boolean).join(", "),
    location,
    types,
    typeLabel: label,
    locality,
    towns: townsFor(location, tags, municipalities),
    schedule: parseOpeningHours(hoursText),
    hoursText,
    phone: formatPhone(tags.phone ?? tags["contact:phone"]),
    website: safeWebUrl(tags.website ?? tags["contact:website"] ?? tags.url),
    photo: isChain ? undefined : businessImage(photosById, id, name) ?? taggedPhoto(tags.image),
    mapsUrl,
    summary: tags.description?.trim().slice(0, 400) || null,
    isChain,
    features,
    // The facts are searchable too, so "kosher" or "wheelchair accessible pharmacy" find what they say.
    searchText: buildSearchText(name, label, types, [tags.brand, tags["healthcare:speciality"], featureWords(features)]),
  };
}

const boundaryArea = (el: OsmElement): Area =>
  makeArea(
    el.tags?.name ?? "",
    (el.members ?? []).map((m) => (m.geometry ?? []).filter((p): p is { lat: number; lon: number } => p !== null)),
  );

/** Splits a download into boundaries and businesses, keeping businesses inside the county. */
export function normalizeElements(elements: OsmElement[], localListings: readonly LocalListing[] = []): OsmPlace[] {
  const isBoundary = (el: OsmElement) => el.type === "relation" && el.tags?.boundary === "administrative";
  const boundaries = elements.filter(isBoundary);
  const countyElement = boundaries.find(
    (el) => el.tags?.admin_level === "6" && el.tags.name === ESSEX_COUNTY_NAME,
  );
  if (!countyElement) throw new Error("county boundary missing from map data");
  const county = boundaryArea(countyElement);
  const municipalities = boundaries.filter((el) => el.tags?.admin_level === "8").map(boundaryArea);

  const byId = new Map<string, OsmPlace>();
  for (const el of elements) {
    if (isBoundary(el)) continue;
    const lat = el.lat ?? el.center?.lat;
    const lng = el.lon ?? el.center?.lon;
    if (lat === undefined || lng === undefined) continue;
    const place = normalizePlace(
      `osm-${el.type}-${el.id}`, { lat, lng }, el.tags ?? {},
      `https://www.openstreetmap.org/${el.type}/${el.id}`, municipalities, county,
    );
    if (place) byId.set(place.id, place);
  }

  for (const { id, location, tags, sourceUrl, replaces } of localListings) {
    const { lat, lng } = location;
    const map = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=19/${lat}/${lng}`;
    const place = normalizePlace(id, location, tags, map, municipalities, county);
    const listingSourceUrl = safeWebUrl(sourceUrl);
    if (!place || place.isChain || !listingSourceUrl) continue;
    if (replaces && byId.get(replaces.id)?.name === replaces.name) byId.delete(replaces.id);

    // Keep the verified listing's ID if the same storefront is later mapped in OpenStreetMap.
    const name = normalizeText(place.name);
    for (const [candidateId, candidate] of byId) {
      if (candidate.locality === place.locality && normalizeText(candidate.name) === name &&
        distanceMeters(place.location, candidate.location) < 55) {
        byId.delete(candidateId);
      }
    }
    byId.set(id, { ...place, listingSourceUrl });
  }
  return [...byId.values()];
}

type OfferLookup = (placeId: string) => Offer | null;

export function toSummary(p: OsmPlace, offerFor: OfferLookup, now = new Date()): PlaceSummary {
  return {
    id: p.id,
    name: p.name,
    address: p.address,
    fullAddress: p.fullAddress,
    location: p.location,
    rating: null,
    reviewCount: 0,
    priceLevel: null,
    photo: p.photo ?? null,
    logo: p.isChain ? undefined : businessImage(logosById, p.id, p.name),
    temporarilyClosed: false,
    categoryId: classifyPlace(p.types, p.name),
    typeLabel: p.typeLabel,
    locality: p.locality,
    open: openStateAt(p.schedule, now),
    phone: p.phone,
    website: p.website,
    mapsUrl: p.mapsUrl,
    listingSourceUrl: p.listingSourceUrl,
    isChain: p.isChain,
    offer: offerFor(p.id),
  };
}

export function toDetails(p: OsmPlace, offerFor: OfferLookup, now = new Date()): PlaceDetails {
  return {
    ...toSummary(p, offerFor, now),
    photos: p.photo ? [p.photo] : [],
    summary: p.summary,
    features: p.features,
    hours: p.schedule ? weekdayLines(p.schedule) : null,
    hoursText: p.hoursText,
  };
}
