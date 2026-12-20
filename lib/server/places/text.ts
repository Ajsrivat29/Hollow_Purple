/** Keyword search over a place's name and map tags. */

/** Extra words people type for a tag, so "haircut" finds a shop tagged "hairdresser". */
const SYNONYMS: Record<string, string> = {
  "amenity=pharmacy": "pharmacy drugstore",
  "amenity=doctors": "doctor physician",
  "amenity=clinic": "clinic medical",
  "amenity=dentist": "dentist dental",
  "amenity=veterinary": "vet veterinarian pets",
  "amenity=cafe": "cafe coffee shop",
  "amenity=ice_cream": "ice cream gelato dessert",
  "amenity=childcare": "daycare child care",
  "amenity=fast_food": "takeout",
  "shop=hairdresser": "hair salon haircut hairdresser blowout",
  "shop=beauty": "beauty salon",
  "shop=massage": "massage spa",
  "shop=bakery": "bakery bread pastry cake",
  "shop=ice_cream": "ice cream gelato dessert",
  "shop=deli": "deli sandwich",
  "shop=supermarket": "grocery supermarket market",
  "shop=greengrocer": "produce",
  "shop=seafood": "fish market",
  "shop=cheese": "cheese shop",
  "shop=health_food": "organic health food",
  "shop=alcohol": "liquor wine",
  "shop=wine": "wine liquor",
  "shop=books": "bookstore book store",
  "shop=gift": "gifts gift shop",
  "shop=toys": "toy store",
  "shop=jewelry": "jewelry jeweler",
  "shop=florist": "florist flowers",
  "shop=clothes": "clothing clothes boutique",
  "shop=bicycle": "bike shop",
  "shop=pet": "pet store pet supplies",
  "shop=sports": "sporting goods",
  "shop=second_hand": "thrift consignment",
  "shop=laundry": "laundry laundromat",
  "shop=dry_cleaning": "dry cleaner dry cleaning cleaners",
  "shop=tailor": "tailor alterations",
  "craft=tailor": "tailor alterations",
  "shop=pet_grooming": "pet grooming groomer dog grooming",
  "shop=car_repair": "auto repair mechanic",
  "shop=optician": "optician eye doctor glasses",
  "shop=hardware": "hardware",
  "office=lawyer": "lawyer attorney",
  "office=estate_agent": "real estate",
  "beauty=nails": "nail salon nails manicure pedicure",
  "cuisine=pizza": "pizza pizzeria",
  "cuisine=japanese": "japanese",
  "cuisine=burger": "burger",
  "cuisine=mexican": "mexican tacos",
  "cuisine=sandwich": "sandwich deli",
  "cuisine=chicken": "chicken wings fried chicken",
  "cuisine=donut": "donut doughnut",
  "cuisine=coffee_shop": "coffee espresso latte",
  "cuisine=bubble_tea": "bubble tea boba",
  "cuisine=barbecue": "bbq barbecue",
  "cuisine=steak_house": "steak steakhouse",
  "cuisine=ice_cream": "ice cream gelato dessert",
};

const SPECIALITIES: Record<string, string> = {
  paediatrics: "pediatrician",
  dermatology: "dermatologist",
  ophthalmology: "eye doctor",
  orthodontics: "orthodontist",
  cardiology: "cardiologist",
  gynaecology: "gynecologist",
  allergology: "allergist",
  physiotherapy: "physical therapy physical therapist",
  general: "primary care family doctor",
};

export const normalizeText = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export function buildSearchText(
  name: string,
  typeLabel: string | null,
  types: string[],
  extras: (string | undefined)[] = [],
): string {
  const parts = [name, typeLabel ?? "", ...extras.map((e) => e ?? "")];
  for (const type of types) {
    parts.push(type.slice(type.indexOf("=") + 1), SYNONYMS[type] ?? "");
  }
  for (const extra of extras) {
    for (const value of extra?.split(";") ?? []) parts.push(SPECIALITIES[value.trim()] ?? "");
  }
  return normalizeText(parts.join(" "));
}

/** Drop simple plural endings: "bakeries" → "bakery", "tacos" → "taco". */
function stem(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (/(?:ch|sh)es$/.test(word)) return word.slice(0, -2);
  return word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word;
}

const startsAWord = (haystack: string, prefix: string) => ` ${haystack}`.includes(` ${prefix}`);

/** Every typed word must start some word in the place's search text. */
export function matchesKeyword(searchText: string, keyword: string): boolean {
  return normalizeText(keyword)
    .split(" ")
    .filter(Boolean)
    .every((word) => startsAWord(searchText, word) || startsAWord(searchText, stem(word)));
}
