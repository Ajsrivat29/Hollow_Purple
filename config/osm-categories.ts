import type { CategoryId } from "@/lib/types";

/**
 * Category → OpenStreetMap tag rules, used for the free listings. Labels and
 * search words live in config/categories.ts.
 *
 * - `tags`: a place belongs to the category if any of its "key=value" tags is
 *   listed. "shop=*" means "any shop no other category claims".
 * - `namePattern`: extra match on the name of a health-care place.
 *
 * Tag reference: https://wiki.openstreetmap.org/wiki/Map_features
 */
export interface CategoryRule {
  id: CategoryId;
  tags: string[];
  namePattern?: RegExp;
}

const values = (key: string, list: string) => list.split(/\s+/).map((v) => `${key}=${v}`);

export const CATEGORIES: CategoryRule[] = [
  {
    id: "all",
    tags: [],
  },
  {
    id: "pharmacies",
    tags: ["amenity=pharmacy", "shop=chemist", "healthcare=pharmacy"],
  },
  {
    id: "hospitals",
    tags: ["amenity=hospital", "healthcare=hospital", "healthcare=urgent_care"],
    namePattern: /urgent\s*care|walk[-\s]?in|immediate\s*care|emergency/i,
  },
  {
    id: "doctors",
    tags: [
      ...values("amenity", "doctors clinic dentist"),
      ...values(
        "healthcare",
        "doctor dentist clinic centre physiotherapist chiropractor optometrist podiatrist psychotherapist laboratory alternative midwife speech_therapist occupational_therapist rehabilitation dialysis audiologist nutrition_counselling counselling",
      ),
      "shop=optician",
      "shop=hearing_aids",
    ],
  },
  {
    id: "restaurants",
    tags: [...values("amenity", "restaurant fast_food food_court pub"), "shop=deli"],
  },
  {
    id: "cafes",
    tags: [
      ...values("amenity", "cafe ice_cream"),
      ...values("shop", "bakery pastry coffee tea confectionery chocolate ice_cream"),
      ...values("cuisine", "coffee_shop bubble_tea bagel donut ice_cream frozen_yogurt juice dessert cake"),
      "craft=confectionery",
      "craft=bakery",
    ],
  },
  {
    id: "groceries",
    tags: [
      ...values("shop", "supermarket grocery convenience greengrocer butcher seafood health_food farm food cheese dairy spices"),
      "amenity=marketplace",
    ],
  },
  {
    id: "salons",
    tags: values("shop", "hairdresser beauty massage tattoo nails"),
  },
  {
    id: "retail",
    tags: ["shop=*"],
  },
  {
    id: "services",
    tags: [
      ...values("shop", "laundry dry_cleaning tailor locksmith pet_grooming car_repair copyshop funeral_directors storage_rental travel_agency shoe_repair"),
      ...values("office", "insurance estate_agent lawyer accountant tax_advisor travel_agent"),
      ...values("amenity", "veterinary car_wash childcare"),
      "craft=*",
    ],
  },
];

export const RULE_BY_ID: Record<CategoryId, CategoryRule> = Object.fromEntries(
  CATEGORIES.map((c) => [c.id, c]),
) as Record<CategoryId, CategoryRule>;

/** Tags some category names exactly; "key=*" wildcards skip these. */
const CLAIMED = new Set(CATEGORIES.flatMap((c) => c.tags).filter((t) => !t.endsWith("=*")));

const isHealthPlace = (types: string[]) =>
  types.some((t) => t.startsWith("healthcare=") || t === "amenity=clinic" || t === "amenity=doctors");

const matchesExact = (c: CategoryRule, type: string) => c.tags.includes(type);

const matchesWildcard = (c: CategoryRule, type: string) =>
  !CLAIMED.has(type) && c.tags.includes(`${type.slice(0, type.indexOf("="))}=*`);

const matchesName = (c: CategoryRule, types: string[], name: string) =>
  !!c.namePattern && isHealthPlace(types) && c.namePattern.test(name);

/** Does a place with these tags / name belong to the category? */
export function placeMatchesCategory(category: CategoryRule, types: string[], name: string): boolean {
  if (category.id === "all") return true;
  return (
    types.some((t) => matchesExact(category, t) || matchesWildcard(category, t)) ||
    matchesName(category, types, name)
  );
}

/**
 * Pick the best category label for a place. `types` must be in priority order:
 * the first tag that some category names exactly wins, then wildcards.
 */
export function classifyPlace(types: string[], name: string): CategoryId | null {
  const named = CATEGORIES.find((c) => matchesName(c, types, name));
  if (named) return named.id;
  for (const matches of [matchesExact, matchesWildcard]) {
    for (const t of types) {
      const hit = CATEGORIES.find((c) => matches(c, t));
      if (hit) return hit.id;
    }
  }
  return null;
}
