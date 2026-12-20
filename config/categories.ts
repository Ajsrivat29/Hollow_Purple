import type { CategoryId } from "@/lib/types";

/**
 * Category → Google Places (New) type mapping.
 *
 * - `searches`: Text Search requests made when the user picks the chip without
 *   typing anything specific. One request per entry, run in parallel and merged.
 * - `types` / `typeSuffixes`: a place belongs to the category if any of its
 *   Google `types` is listed (or ends with a suffix). Used to post-filter results
 *   and to label each card.
 * - `namePattern`: extra match on the business name (e.g. "urgent care" has no
 *   dedicated Google type).
 * - `terms`: words the search-bar parser treats as "this whole category"
 *   (removed from the query, the chip's searches are used instead).
 * - `specifics`: words that imply the category but are narrower than it, so
 *   they stay in the query text ("pizza" → Restaurants, still searches "pizza").
 *
 * Type list reference:
 * https://developers.google.com/maps/documentation/places/web-service/place-types
 */
export interface CategoryConfig {
  id: CategoryId;
  label: string;
  searches: { textQuery: string; includedType?: string }[];
  types: string[];
  typeSuffixes?: string[];
  namePattern?: RegExp;
  terms: string[];
  specifics: string[];
}

export const CATEGORIES: CategoryConfig[] = [
  {
    id: "all",
    label: "All",
    searches: [],
    types: [],
    terms: [],
    specifics: [],
  },
  {
    id: "pharmacies",
    label: "Pharmacies",
    searches: [{ textQuery: "pharmacy", includedType: "pharmacy" }],
    types: ["pharmacy", "drugstore"],
    terms: ["pharmacy", "pharmacies", "drugstore", "drug store", "chemist", "apothecary"],
    specifics: ["compounding pharmacy"],
  },
  {
    id: "hospitals",
    label: "Hospitals & Urgent Care",
    searches: [
      { textQuery: "hospital", includedType: "hospital" },
      { textQuery: "urgent care", includedType: "medical_clinic" },
    ],
    types: ["hospital", "general_hospital", "medical_center", "medical_clinic"],
    namePattern: /urgent\s*care|walk[-\s]?in|immediate\s*care|emergency/i,
    terms: ["hospitals and urgent care", "hospitals & urgent care"],
    specifics: [
      "hospital",
      "urgent care",
      "emergency room",
      "emergency",
      "walk-in clinic",
      "walk in clinic",
      "immediate care",
    ],
  },
  {
    id: "doctors",
    label: "Doctors & Clinics",
    searches: [
      { textQuery: "doctor", includedType: "doctor" },
      { textQuery: "medical clinic", includedType: "medical_clinic" },
      { textQuery: "dentist", includedType: "dentist" },
    ],
    types: [
      "doctor",
      "medical_clinic",
      "medical_center",
      "dentist",
      "dental_clinic",
      "chiropractor",
      "physiotherapist",
      "skin_care_clinic",
      "medical_lab",
    ],
    terms: ["doctors and clinics", "doctors & clinics", "medical", "physicians"],
    specifics: [
      "doctor",
      "physician",
      "clinic",
      "dentist",
      "dental",
      "pediatrician",
      "dermatologist",
      "orthodontist",
      "chiropractor",
      "physical therapy",
      "physical therapist",
      "optometrist",
      "eye doctor",
      "primary care",
      "family doctor",
      "cardiologist",
      "gynecologist",
      "allergist",
      "podiatrist",
    ],
  },
  {
    id: "restaurants",
    label: "Restaurants",
    searches: [{ textQuery: "restaurant", includedType: "restaurant" }],
    types: [
      "restaurant",
      "diner",
      "bistro",
      "steak_house",
      "gastropub",
      "pizza_delivery",
      "meal_takeaway",
      "sandwich_shop",
      "deli",
      "noodle_shop",
      "salad_shop",
      "food_court",
      "bar_and_grill",
      "kebab_shop",
    ],
    typeSuffixes: ["_restaurant"],
    terms: ["restaurants", "restaurant", "places to eat", "place to eat", "food", "dining", "eats", "eat"],
    specifics: [
      "pizza", "pizzeria", "sushi", "burger", "burgers", "taco", "tacos", "mexican", "italian",
      "chinese", "thai", "indian", "japanese", "korean", "ramen", "pho", "vietnamese", "steak",
      "steakhouse", "seafood", "bbq", "barbecue", "vegan", "vegetarian", "brunch", "breakfast",
      "diner", "deli", "sandwich", "sandwiches", "salad", "mediterranean", "greek", "french",
      "middle eastern", "halal", "kosher", "noodles", "dumplings", "wings", "fried chicken",
      "poke", "gyro", "falafel", "takeout", "lunch", "dinner", "fine dining", "spanish",
      "tapas", "lebanese", "turkish", "peruvian", "cuban", "caribbean", "portuguese", "american",
    ],
  },
  {
    id: "cafes",
    label: "Cafés & Bakeries",
    searches: [
      { textQuery: "cafe", includedType: "cafe" },
      { textQuery: "bakery", includedType: "bakery" },
    ],
    types: [
      "cafe",
      "coffee_shop",
      "coffee_roastery",
      "coffee_stand",
      "bakery",
      "bagel_shop",
      "cake_shop",
      "pastry_shop",
      "donut_shop",
      "dessert_shop",
      "ice_cream_shop",
      "tea_house",
      "juice_shop",
      "acai_shop",
      "chocolate_shop",
      "confectionery",
      "candy_store",
    ],
    terms: ["cafes and bakeries", "cafés and bakeries", "cafés & bakeries", "cafes & bakeries"],
    specifics: [
      "cafe", "café", "cafes", "cafés", "coffee shop", "coffee", "espresso", "latte", "bakery",
      "bakeries", "tea", "bubble tea", "boba", "bagel", "bagels", "donut", "donuts", "doughnut",
      "doughnuts", "pastry", "pastries", "cake", "cakes", "cupcake", "cupcakes", "dessert",
      "desserts", "ice cream", "gelato", "croissant", "croissants", "bread", "juice", "smoothie",
      "smoothies", "cookies", "chocolate",
    ],
  },
  {
    id: "groceries",
    label: "Groceries & Markets",
    searches: [
      { textQuery: "grocery store", includedType: "grocery_store" },
      { textQuery: "specialty food market", includedType: "market" },
    ],
    types: [
      "grocery_store",
      "supermarket",
      "market",
      "farmers_market",
      "butcher_shop",
      "health_food_store",
      "asian_grocery_store",
      "food_store",
      "discount_supermarket",
    ],
    terms: ["groceries", "grocery", "grocery store", "grocery stores", "groceries and markets", "groceries & markets"],
    specifics: [
      "supermarket", "market", "markets", "butcher", "farmers market", "organic", "produce",
      "fish market", "cheese shop", "specialty foods", "health food",
    ],
  },
  {
    id: "salons",
    label: "Salons & Personal Care",
    searches: [
      { textQuery: "hair salon", includedType: "hair_salon" },
      { textQuery: "nail salon", includedType: "nail_salon" },
      { textQuery: "barber shop", includedType: "barber_shop" },
    ],
    types: [
      "hair_salon",
      "hair_care",
      "beauty_salon",
      "barber_shop",
      "nail_salon",
      "beautician",
      "makeup_artist",
      "spa",
      "massage_spa",
      "massage",
      "skin_care_clinic",
      "tanning_studio",
      "body_art_service",
    ],
    terms: ["salons", "salon", "personal care", "beauty", "salons and personal care", "salons & personal care"],
    specifics: [
      "haircut", "haircuts", "hair", "hair salon", "barber", "barbershop", "barber shop",
      "nails", "nail salon", "manicure", "pedicure", "spa", "massage", "facial", "facials",
      "waxing", "brows", "lashes", "blowout", "tattoo",
    ],
  },
  {
    id: "retail",
    label: "Retail Shops",
    searches: [
      { textQuery: "boutique", includedType: "clothing_store" },
      { textQuery: "gift shop", includedType: "gift_shop" },
      { textQuery: "book store", includedType: "book_store" },
    ],
    types: [
      "clothing_store",
      "womens_clothing_store",
      "shoe_store",
      "gift_shop",
      "book_store",
      "jewelry_store",
      "toy_store",
      "furniture_store",
      "home_goods_store",
      "sporting_goods_store",
      "sportswear_store",
      "bicycle_store",
      "pet_store",
      "cosmetics_store",
      "florist",
      "thrift_store",
      "electronics_store",
      "hardware_store",
      "garden_center",
      "liquor_store",
      "tea_store",
    ],
    terms: ["retail", "retail shops", "shops", "shopping", "stores", "shop", "store"],
    specifics: [
      "boutique", "boutiques", "clothing", "clothes", "shoes", "gifts", "gift shop", "books",
      "bookstore", "book store", "toys", "toy store", "jewelry", "jeweler", "florist", "flowers",
      "furniture", "home goods", "hardware", "pet store", "pet supplies", "wine", "liquor",
      "thrift", "consignment", "bike shop", "sporting goods",
    ],
  },
  {
    id: "services",
    label: "Services",
    searches: [
      { textQuery: "dry cleaner", includedType: "laundry" },
      { textQuery: "tailor", includedType: "tailor" },
      { textQuery: "pet grooming", includedType: "pet_care" },
    ],
    types: [
      "laundry",
      "tailor",
      "locksmith",
      "plumber",
      "electrician",
      "painter",
      "roofing_contractor",
      "moving_company",
      "storage",
      "pet_care",
      "pet_boarding_service",
      "veterinary_care",
      "insurance_agency",
      "real_estate_agency",
      "lawyer",
      "accounting",
      "travel_agency",
      "car_repair",
      "car_wash",
      "shipping_service",
      "child_care_agency",
    ],
    terms: ["services", "local services", "service"],
    specifics: [
      "dry cleaner", "dry cleaners", "dry cleaning", "cleaners", "laundry", "laundromat",
      "tailor", "alterations", "plumber", "electrician", "locksmith", "pet grooming", "groomer",
      "dog grooming", "vet", "veterinarian", "real estate", "insurance", "lawyer", "attorney",
      "accountant", "auto repair", "mechanic", "car wash", "shoe repair", "movers", "daycare",
    ],
  },
];

export const CATEGORY_BY_ID: Record<CategoryId, CategoryConfig> = Object.fromEntries(
  CATEGORIES.map((c) => [c.id, c]),
) as Record<CategoryId, CategoryConfig>;

export const CATEGORY_IDS = CATEGORIES.map((c) => c.id);

/**
 * "All" with nothing typed uses Nearby Search (New), which accepts several
 * types per request and ranks by popularity. Three groups keep the mix varied.
 */
export const BROWSE_ALL_GROUPS: string[][] = [
  ["restaurant", "cafe", "coffee_shop", "bakery", "bagel_shop", "ice_cream_shop", "pizza_restaurant", "deli"],
  ["clothing_store", "gift_shop", "book_store", "jewelry_store", "grocery_store", "market", "florist", "toy_store", "shoe_store", "home_goods_store"],
  ["pharmacy", "hair_salon", "beauty_salon", "nail_salon", "barber_shop", "spa", "doctor", "dentist", "laundry", "tailor"],
];

/** Does a place with these Google types / name belong to the category? */
export function placeMatchesCategory(
  category: CategoryConfig,
  types: string[],
  name: string,
): boolean {
  if (category.id === "all") return true;
  if (types.some((t) => category.types.includes(t))) return true;
  if (category.typeSuffixes?.some((s) => types.some((t) => t.endsWith(s)))) return true;
  if (category.namePattern?.test(name)) return true;
  return false;
}

/**
 * Pick the best category label for a place. Checks the primary type first so a
 * pizza place with a "bar" secondary type still reads as a restaurant.
 */
export function classifyPlace(
  primaryType: string | null,
  types: string[],
  name: string,
): CategoryId | null {
  const ordered = primaryType ? [primaryType, ...types] : types;
  for (const t of ordered) {
    for (const c of CATEGORIES) {
      if (c.id === "all") continue;
      if (c.types.includes(t) || c.typeSuffixes?.some((s) => t.endsWith(s))) return c.id;
    }
  }
  for (const c of CATEGORIES) {
    if (c.namePattern?.test(name)) return c.id;
  }
  return null;
}
