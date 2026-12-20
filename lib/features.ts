/**
 * "Good to know": practical facts about a business (can I get in with a wheelchair? may I bring my dog?
 * is there takeout?), read from the OpenStreetMap tags volunteers add.
 * Nothing is inferred. A fact appears only when the tags state it.
 * Shared by the server (which reads the tags) and the browser (which shows the facts).
 * Adapted from the `edwin` branch.
 */

export type FeatureGroup = "accessibility" | "atmosphere" | "service" | "payment";

export interface PlaceFeature {
  id: string;
  label: string;
  group: FeatureGroup;
  /** False means the source says the business does NOT have this. Only kept where that matters (access). */
  yes: boolean;
}

export const FEATURE_GROUPS: { id: FeatureGroup; title: string }[] = [
  { id: "accessibility", title: "Accessibility" },
  { id: "atmosphere", title: "Good for" },
  { id: "service", title: "Ordering & service" },
  { id: "payment", title: "Payment" },
];

interface Definition {
  label: string;
  group: FeatureGroup;
  /** Shown when the source says the opposite. Only set where knowing that matters. */
  noLabel?: string;
  /** Extra words that should make the OpenStreetMap keyword search find this ("kosher pizza"). */
  words?: string;
}

const DEFS = {
  "wheelchair": { label: "Wheelchair accessible", group: "accessibility", noLabel: "Not wheelchair accessible", words: "wheelchair accessible handicap accessible" },
  "wheelchair-partly": { label: "Partly wheelchair accessible", group: "accessibility", words: "wheelchair accessible" },
  "dogs": { label: "Dogs allowed", group: "atmosphere", words: "dog friendly dogs allowed pet friendly" },
  "outdoor-seating": { label: "Outdoor seating", group: "atmosphere", words: "outdoor seating patio" },
  "kids-area": { label: "Kids’ area", group: "atmosphere", words: "kid friendly family friendly" },
  "changing-table": { label: "Baby changing table", group: "atmosphere" },
  "wifi": { label: "Wi-Fi", group: "atmosphere", words: "wifi wi fi" },
  "vegetarian": { label: "Vegetarian options", group: "atmosphere", words: "vegetarian" },
  "vegetarian-only": { label: "Vegetarian only", group: "atmosphere", words: "vegetarian" },
  "vegan": { label: "Vegan options", group: "atmosphere", words: "vegan" },
  "vegan-only": { label: "Vegan only", group: "atmosphere", words: "vegan" },
  "kosher": { label: "Kosher", group: "atmosphere", words: "kosher" },
  "halal": { label: "Halal", group: "atmosphere", words: "halal" },
  "takeout": { label: "Takeout", group: "service", words: "takeout takeaway" },
  "delivery": { label: "Delivery", group: "service", words: "delivery" },
  "drive-through": { label: "Drive-through", group: "service" },
  "reservations": { label: "Takes reservations", group: "service" },
  "pay-credit": { label: "Credit cards", group: "payment" },
  "pay-debit": { label: "Debit cards", group: "payment" },
  "pay-contactless": { label: "Contactless payment", group: "payment" },
  "pay-cash-only": { label: "Cash only", group: "payment" },
} as const satisfies Record<string, Definition>;

type FeatureId = keyof typeof DEFS;

function feature(id: FeatureId, yes = true): PlaceFeature | null {
  const def: Definition = DEFS[id];
  if (yes) return { id, label: def.label, group: def.group, yes: true };
  return def.noLabel ? { id, label: def.noLabel, group: def.group, yes: false } : null;
}

const compact = (list: (PlaceFeature | null)[]): PlaceFeature[] => {
  const seen = new Set<string>();
  return list.filter((f): f is PlaceFeature => {
    if (!f || seen.has(f.id)) return false;
    seen.add(f.id);
    return true;
  });
};

// ---- OpenStreetMap tags ---------------------------------------------------------

type Tags = Record<string, string | undefined>;

const lower = (v: string | undefined) => v?.trim().toLowerCase() ?? "";
const yesish = (v: string | undefined) => ["yes", "only", "designated"].includes(lower(v));

/** Reads the amenity tags volunteers add to businesses. Missing tags say nothing. */
export function osmFeatures(tags: Tags): PlaceFeature[] {
  const wheelchair = lower(tags.wheelchair);
  const wifi = ["wlan", "wifi", "yes"].includes(lower(tags.internet_access)) && lower(tags["internet_access:fee"]) !== "yes";
  const diet = (key: "vegetarian" | "vegan" | "kosher" | "halal") => lower(tags[`diet:${key}`]);

  return compact([
    wheelchair === "yes" || wheelchair === "designated" ? feature("wheelchair") : wheelchair === "limited" ? feature("wheelchair-partly") : wheelchair === "no" ? feature("wheelchair", false) : null,
    ["yes", "leashed"].includes(lower(tags.dog)) || lower(tags.dogs) === "yes" ? feature("dogs") : null,
    lower(tags.outdoor_seating) === "yes" ? feature("outdoor-seating") : null,
    lower(tags.kids_area) === "yes" ? feature("kids-area") : null,
    lower(tags.changing_table) === "yes" ? feature("changing-table") : null,
    wifi ? feature("wifi") : null,
    diet("vegetarian") === "only" ? feature("vegetarian-only") : yesish(tags["diet:vegetarian"]) ? feature("vegetarian") : null,
    diet("vegan") === "only" ? feature("vegan-only") : yesish(tags["diet:vegan"]) ? feature("vegan") : null,
    yesish(tags["diet:kosher"]) ? feature("kosher") : null,
    yesish(tags["diet:halal"]) ? feature("halal") : null,
    yesish(tags.takeaway) ? feature("takeout") : null,
    lower(tags.delivery) === "yes" ? feature("delivery") : null,
    lower(tags.drive_through) === "yes" ? feature("drive-through") : null,
    ["yes", "required", "recommended"].includes(lower(tags.reservation)) ? feature("reservations") : null,
    lower(tags["payment:credit_cards"]) === "yes" ? feature("pay-credit") : null,
    lower(tags["payment:debit_cards"]) === "yes" ? feature("pay-debit") : null,
    lower(tags["payment:contactless"]) === "yes" ? feature("pay-contactless") : null,
    lower(tags["payment:cash"]) === "only" ? feature("pay-cash-only") : null,
  ]);
}

// ---- Using them -----------------------------------------------------------------

/** Words for the free listings' keyword search, from the facts that are true. */
export function featureWords(features: PlaceFeature[]): string {
  return features
    .filter((f) => f.yes)
    .map((f) => (DEFS[f.id as FeatureId] as Definition | undefined)?.words ?? "")
    .filter(Boolean)
    .join(" ");
}

/** The facts for each group, in the order they are shown; empty groups are left out. */
export function groupFeatures(features: PlaceFeature[]): { id: FeatureGroup; title: string; items: PlaceFeature[] }[] {
  return FEATURE_GROUPS.map((g) => ({ ...g, items: features.filter((f) => f.group === g.id) })).filter((g) => g.items.length > 0);
}
