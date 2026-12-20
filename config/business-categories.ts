/**
 * Business categories for the Essex Local directory, and the rules that sort
 * an OpenStreetMap feature into one of them.
 *
 * Plain TypeScript with no path aliases so both the Next.js app and the Node
 * data scripts can import it. `icon` is a Lucide icon name for the map pins
 * (fork and knife, cup, scissors, wrench, stethoscope, bag, ...).
 */
export const BUSINESS_CATEGORIES = [
  { id: "restaurants", label: "Restaurants", icon: "utensils-crossed" },
  { id: "cafes", label: "Cafés & bakeries", icon: "coffee" },
  { id: "bars", label: "Bars & nightlife", icon: "beer" },
  { id: "salons", label: "Barbers & salons", icon: "scissors" },
  { id: "auto-home", label: "Auto & home repair", icon: "wrench" },
  { id: "medical", label: "Medical & dental", icon: "stethoscope" },
  { id: "retail", label: "Retail & boutiques", icon: "shopping-bag" },
  { id: "groceries", label: "Groceries", icon: "shopping-basket" },
  { id: "fitness", label: "Gyms & studios", icon: "dumbbell" },
  { id: "professional", label: "Professional services", icon: "briefcase" },
  { id: "pets", label: "Pets & vets", icon: "paw-print" },
  { id: "education", label: "Kids & education", icon: "graduation-cap" },
  { id: "arts", label: "Arts & entertainment", icon: "palette" },
  { id: "lodging", label: "Lodging", icon: "bed" },
  { id: "services", label: "Other services", icon: "store" },
] as const;

export type BusinessCategory = (typeof BUSINESS_CATEGORIES)[number]["id"];

export const CATEGORY_IDS = BUSINESS_CATEGORIES.map((c) => c.id) as BusinessCategory[];

export const CATEGORY_BY_ID = Object.fromEntries(BUSINESS_CATEGORIES.map((c) => [c.id, c])) as Record<
  BusinessCategory,
  (typeof BUSINESS_CATEGORIES)[number]
>;

type Tags = Record<string, string | undefined>;
const set = (list: string) => new Set(list.split(/\s+/));

/** Multi-valued OSM tags look like "pizza;italian". */
function values(tags: Tags, key: string): string[] {
  return (tags[key] ?? "")
    .split(";")
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
}
const hasAny = (tags: Tags, key: string, list: Set<string>) => values(tags, key).some((v) => list.has(v));

const CAFE_SHOPS = set("bakery pastry coffee tea confectionery chocolate ice_cream frozen_yogurt cake");
const CAFE_CUISINES = set("coffee_shop bubble_tea bagel donut ice_cream frozen_yogurt juice dessert cake tea");
const BAR_AMENITIES = set("bar pub nightclub biergarten");
const FOOD_AMENITIES = set("restaurant fast_food food_court");
const MEDICAL_AMENITIES = set("pharmacy clinic doctors dentist");
const MEDICAL_SHOPS = set("optician hearing_aids chemist medical_supply");
const SALON_SHOPS = set("hairdresser barber beauty massage tattoo nails");
const FITNESS_LEISURE = set("fitness_centre sports_centre dance yoga");
const FITNESS_SPORTS = set("yoga pilates karate taekwondo martial_arts judo boxing crossfit gymnastics dancing fitness climbing krav_maga kickboxing");
const EDUCATION_AMENITIES = set("childcare kindergarten music_school language_school driving_school prep_school tutoring");
const ARTS_AMENITIES = set("cinema theatre arts_centre");
const ARTS_LEISURE = set("bowling_alley escape_game amusement_arcade miniature_golf ice_rink");
const LODGING = set("hotel motel guest_house hostel");
const AUTO_SHOPS = set("car_repair tyres car_parts car motorcycle motorcycle_repair car_wash locksmith");
const HOME_CRAFTS = set(
  "electrician plumber hvac carpenter painter roofer glaziery handyman locksmith builder plasterer tiler window_construction stonemason gardener sweep chimney_sweeper floorer insulation scaffolder metal_construction",
);
const OFFICES = set(
  "lawyer accountant tax_advisor estate_agent insurance financial financial_advisor architect employment_agency notary travel_agent therapist consulting",
);
const GROCERY_SHOPS = set(
  "supermarket grocery convenience greengrocer butcher seafood health_food farm cheese dairy spices food frozen_food nuts organic general",
);
const SERVICE_SHOPS = set(
  "laundry dry_cleaning tailor copyshop funeral_directors travel_agency storage_rental shoe_repair printing photo_studio money_lender pawnbroker",
);

export interface Categorized {
  category: BusinessCategory;
  /** True when the tags only say "a shop" or "a craft" with no detail. */
  vague: boolean;
}

/** First rule that matches wins, so order is the priority. */
export function categorize(tags: Tags): Categorized | null {
  const shop = values(tags, "shop");
  const vagueShop = shop.length > 0 && shop.every((s) => s === "yes");
  const ok = (category: BusinessCategory, vague = false): Categorized => ({ category, vague });

  if (shop.some((s) => s === "vacant" || s === "no" || s === "disused")) return null;

  // Food and drink: the café check runs first so a bakery with seating stays a bakery.
  if (hasAny(tags, "amenity", set("cafe ice_cream")) || hasAny(tags, "shop", CAFE_SHOPS) || hasAny(tags, "craft", set("bakery confectionery"))) {
    return ok("cafes");
  }
  if (tags.amenity === "fast_food" && hasAny(tags, "cuisine", CAFE_CUISINES)) return ok("cafes");
  if (hasAny(tags, "amenity", BAR_AMENITIES)) return ok("bars");
  if (hasAny(tags, "amenity", FOOD_AMENITIES) || hasAny(tags, "shop", set("deli"))) return ok("restaurants");

  // Health and pets.
  if (tags.amenity === "veterinary" || hasAny(tags, "shop", set("pet pet_grooming"))) return ok("pets");
  if (hasAny(tags, "amenity", MEDICAL_AMENITIES) || tags.healthcare || hasAny(tags, "shop", MEDICAL_SHOPS)) return ok("medical");

  // Beauty, fitness, learning, culture, stays.
  if (hasAny(tags, "shop", SALON_SHOPS) || tags.beauty || hasAny(tags, "leisure", set("spa")) || tags.amenity === "spa") return ok("salons");
  if (hasAny(tags, "leisure", FITNESS_LEISURE) || tags.amenity === "dancing_school" || (tags.leisure && hasAny(tags, "sport", FITNESS_SPORTS))) return ok("fitness");
  if (hasAny(tags, "amenity", EDUCATION_AMENITIES) || tags.office === "educational_institution" || hasAny(tags, "shop", set("tutoring"))) return ok("education");
  if (hasAny(tags, "amenity", ARTS_AMENITIES) || hasAny(tags, "leisure", ARTS_LEISURE) || tags.tourism === "gallery" || tags.tourism === "museum") return ok("arts");
  if (hasAny(tags, "tourism", LODGING)) return ok("lodging");

  // Repair trades.
  if (tags.amenity === "car_wash" || hasAny(tags, "shop", AUTO_SHOPS)) return ok("auto-home");
  if (hasAny(tags, "craft", HOME_CRAFTS)) return ok("auto-home");

  // Professional offices.
  if (hasAny(tags, "office", OFFICES)) return ok("professional");

  // Food shops and everyday services.
  if (hasAny(tags, "shop", GROCERY_SHOPS) || tags.amenity === "marketplace") return ok("groceries");
  if (hasAny(tags, "shop", SERVICE_SHOPS) || tags.amenity === "childcare") return ok("services");
  if (tags.craft) return ok("services", tags.craft === "yes");

  if (shop.length > 0) return ok("retail", vagueShop);
  return null;
}

const CAPITAL_FIX: Record<string, string> = {
  hairdresser: "Hair salon",
  beauty: "Beauty salon",
  nails: "Nail salon",
  massage: "Massage",
  tattoo: "Tattoo studio",
  fitness_centre: "Gym",
  sports_centre: "Sports center",
  dance: "Dance studio",
  dancing_school: "Dance school",
  car_repair: "Auto repair",
  car_parts: "Auto parts",
  tyres: "Tire shop",
  doctors: "Doctor’s office",
  dentist: "Dentist",
  clinic: "Clinic",
  pharmacy: "Pharmacy",
  chemist: "Drugstore",
  optician: "Optician",
  veterinary: "Veterinarian",
  cafe: "Café",
  ice_cream: "Ice cream shop",
  bakery: "Bakery",
  fast_food: "Fast food",
  restaurant: "Restaurant",
  pub: "Pub",
  bar: "Bar",
  deli: "Deli",
  convenience: "Convenience store",
  supermarket: "Supermarket",
  greengrocer: "Greengrocer",
  clothes: "Clothing boutique",
  estate_agent: "Real estate agency",
  tax_advisor: "Tax advisor",
  lawyer: "Law office",
  accountant: "Accountant",
  insurance: "Insurance agency",
  dry_cleaning: "Dry cleaner",
  childcare: "Child care",
  hvac: "HVAC",
};

const titleCase = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A human label such as "Italian restaurant" or "Barbershop". */
export function subcategoryLabel(tags: Tags, name: string): string | null {
  const cuisine = values(tags, "cuisine")[0];
  if (tags.amenity === "restaurant" || tags.amenity === "fast_food") {
    if (cuisine && cuisine !== "regional") return `${titleCase(cuisine.replace(/_/g, " "))} ${tags.amenity === "restaurant" ? "restaurant" : "takeout"}`;
  }
  if ((tags.shop === "hairdresser" || tags.shop === "barber") && /barber/i.test(name)) return "Barbershop";
  for (const key of ["amenity", "shop", "healthcare", "craft", "office", "leisure", "tourism"]) {
    const value = values(tags, key)[0];
    if (!value || value === "yes") continue;
    if (CAPITAL_FIX[value]) return CAPITAL_FIX[value];
    const text = titleCase(value.replace(/_/g, " "));
    return key === "shop" && !/(shop|store)$/i.test(text) ? `${text} shop` : text;
  }
  return null;
}
