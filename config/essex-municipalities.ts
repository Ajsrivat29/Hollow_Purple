/**
 * The 22 municipalities of Essex County, NJ.
 *
 * Plain TypeScript with no path aliases so both the Next.js app and the Node
 * data scripts can import it.
 *
 * - `osmNames`: how the town's administrative boundary is named in OpenStreetMap
 *   (matched after stripping "Township of", "City", "Borough", ...).
 * - `cityAliases`: values of the `addr:city` tag that belong to the town
 *   (neighbourhood post offices such as Short Hills or Upper Montclair).
 * - `population`: rounded 2020 Census figure. Only used to judge whether a
 *   town's business count looks suspiciously low, never shown to visitors.
 * - `center`: approximate [lat, lng], used as a last-resort fallback and for
 *   the map's zoom-to-town animation.
 */
export interface Municipality {
  slug: string;
  name: string;
  osmNames: string[];
  cityAliases: string[];
  population: number;
  center: [number, number];
}

export const MUNICIPALITIES: Municipality[] = [
  { slug: "belleville", name: "Belleville", osmNames: ["Belleville"], cityAliases: ["Belleville"], population: 38200, center: [40.7939, -74.1505] },
  { slug: "bloomfield", name: "Bloomfield", osmNames: ["Bloomfield"], cityAliases: ["Bloomfield"], population: 53100, center: [40.8068, -74.1854] },
  { slug: "caldwell", name: "Caldwell", osmNames: ["Caldwell"], cityAliases: ["Caldwell"], population: 9000, center: [40.8398, -74.2751] },
  { slug: "cedar-grove", name: "Cedar Grove", osmNames: ["Cedar Grove"], cityAliases: ["Cedar Grove"], population: 12700, center: [40.8556, -74.229] },
  { slug: "east-orange", name: "East Orange", osmNames: ["East Orange"], cityAliases: ["East Orange"], population: 69600, center: [40.7673, -74.2049] },
  { slug: "essex-fells", name: "Essex Fells", osmNames: ["Essex Fells"], cityAliases: ["Essex Fells"], population: 2100, center: [40.8284, -74.2785] },
  { slug: "fairfield", name: "Fairfield", osmNames: ["Fairfield"], cityAliases: ["Fairfield"], population: 7600, center: [40.8826, -74.3046] },
  { slug: "glen-ridge", name: "Glen Ridge", osmNames: ["Glen Ridge"], cityAliases: ["Glen Ridge"], population: 7700, center: [40.804, -74.2046] },
  { slug: "irvington", name: "Irvington", osmNames: ["Irvington"], cityAliases: ["Irvington"], population: 61200, center: [40.7248, -74.2321] },
  { slug: "livingston", name: "Livingston", osmNames: ["Livingston"], cityAliases: ["Livingston"], population: 30400, center: [40.7959, -74.3149] },
  { slug: "maplewood", name: "Maplewood", osmNames: ["Maplewood"], cityAliases: ["Maplewood"], population: 25700, center: [40.7312, -74.2735] },
  { slug: "millburn", name: "Millburn & Short Hills", osmNames: ["Millburn"], cityAliases: ["Millburn", "Short Hills"], population: 20100, center: [40.7353, -74.3237] },
  { slug: "montclair", name: "Montclair", osmNames: ["Montclair"], cityAliases: ["Montclair", "Upper Montclair"], population: 40900, center: [40.8259, -74.209] },
  { slug: "newark", name: "Newark", osmNames: ["Newark"], cityAliases: ["Newark"], population: 311500, center: [40.7357, -74.1724] },
  { slug: "north-caldwell", name: "North Caldwell", osmNames: ["North Caldwell"], cityAliases: ["North Caldwell"], population: 6800, center: [40.841, -74.276] },
  { slug: "nutley", name: "Nutley", osmNames: ["Nutley"], cityAliases: ["Nutley"], population: 30100, center: [40.8223, -74.1595] },
  { slug: "orange", name: "Orange", osmNames: ["Orange"], cityAliases: ["Orange"], population: 32500, center: [40.7706, -74.233] },
  { slug: "roseland", name: "Roseland", osmNames: ["Roseland"], cityAliases: ["Roseland"], population: 6300, center: [40.8206, -74.2938] },
  { slug: "south-orange", name: "South Orange", osmNames: ["South Orange", "South Orange Village"], cityAliases: ["South Orange"], population: 18400, center: [40.749, -74.261] },
  { slug: "verona", name: "Verona", osmNames: ["Verona"], cityAliases: ["Verona"], population: 14300, center: [40.8301, -74.2402] },
  { slug: "west-caldwell", name: "West Caldwell", osmNames: ["West Caldwell"], cityAliases: ["West Caldwell"], population: 11000, center: [40.8484, -74.3039] },
  { slug: "west-orange", name: "West Orange", osmNames: ["West Orange"], cityAliases: ["West Orange"], population: 48800, center: [40.7987, -74.239] },
];

export const MUNICIPALITY_BY_SLUG = Object.fromEntries(MUNICIPALITIES.map((m) => [m.slug, m])) as Record<
  string,
  Municipality
>;

/** Lowercase an OSM municipality name and drop "Township of", "City", ... */
export function normalizeMunicipalityName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\b(township|city|borough|village|town)\s+of\s+/g, "")
    .replace(/\s+(township|city|borough|village|town)$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
