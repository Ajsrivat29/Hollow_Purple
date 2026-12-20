import type { Bounds, LatLng, TownId } from "@/lib/types";

/**
 * Towns we support. Bounds are slightly generous rectangles used as the Places
 * `locationRestriction`; results are then filtered precisely by ZIP code /
 * locality (towns) or by county name (Essex County).
 */
export interface TownConfig {
  id: TownId;
  label: string;
  /** Appended to text queries: "pizza in Millburn, NJ". */
  queryLocation: string;
  /** Municipality names as OpenStreetMap spells them. */
  osmNames: string[];
  /** Words the search-bar parser recognises for this town. */
  aliases: string[];
  zips: string[];
  localities: string[];
  bounds: Bounds;
  center: LatLng;
  /** Radius in meters for Nearby Search (browse "All"). */
  radius: number;
}

export const TOWNS: TownConfig[] = [
  {
    id: "essex",
    label: "All Essex County",
    queryLocation: "Essex County, NJ",
    osmNames: [],
    aliases: ["essex county", "essex"],
    zips: [],
    localities: [],
    bounds: { low: { lat: 40.672, lng: -74.385 }, high: { lat: 40.895, lng: -74.108 } },
    center: { lat: 40.787, lng: -74.245 },
    radius: 14000,
  },
  {
    id: "livingston",
    label: "Livingston",
    queryLocation: "Livingston, NJ",
    osmNames: ["Livingston"],
    aliases: ["livingston"],
    zips: ["07039"],
    localities: ["Livingston"],
    bounds: { low: { lat: 40.762, lng: -74.372 }, high: { lat: 40.832, lng: -74.27 } },
    center: { lat: 40.7959, lng: -74.3149 },
    radius: 4500,
  },
  {
    id: "millburn",
    label: "Millburn & Short Hills",
    queryLocation: "Millburn, NJ",
    osmNames: ["Millburn"],
    aliases: ["millburn", "short hills", "shorthills", "millburn township"],
    zips: ["07041", "07078"],
    localities: ["Millburn", "Short Hills"],
    bounds: { low: { lat: 40.698, lng: -74.38 }, high: { lat: 40.768, lng: -74.275 } },
    center: { lat: 40.7353, lng: -74.3237 },
    radius: 4500,
  },
  {
    id: "west-orange",
    label: "West Orange",
    queryLocation: "West Orange, NJ",
    osmNames: ["West Orange"],
    aliases: ["west orange"],
    zips: ["07052"],
    localities: ["West Orange"],
    bounds: { low: { lat: 40.762, lng: -74.295 }, high: { lat: 40.832, lng: -74.205 } },
    center: { lat: 40.7987, lng: -74.239 },
    radius: 4500,
  },
  {
    id: "roseland",
    label: "Roseland",
    queryLocation: "Roseland, NJ",
    osmNames: ["Roseland"],
    aliases: ["roseland"],
    zips: ["07068"],
    localities: ["Roseland"],
    bounds: { low: { lat: 40.805, lng: -74.33 }, high: { lat: 40.84, lng: -74.276 } },
    center: { lat: 40.8206, lng: -74.2938 },
    radius: 2500,
  },
  {
    id: "maplewood",
    label: "Maplewood",
    queryLocation: "Maplewood, NJ",
    osmNames: ["Maplewood"],
    aliases: ["maplewood"],
    zips: ["07040"],
    localities: ["Maplewood"],
    bounds: { low: { lat: 40.708, lng: -74.3 }, high: { lat: 40.752, lng: -74.24 } },
    center: { lat: 40.7312, lng: -74.2735 },
    radius: 3000,
  },
];

export const TOWN_BY_ID: Record<TownId, TownConfig> = Object.fromEntries(
  TOWNS.map((t) => [t.id, t]),
) as Record<TownId, TownConfig>;

export const TOWN_IDS = TOWNS.map((t) => t.id);

export const ESSEX_COUNTY_NAME = "Essex County";
