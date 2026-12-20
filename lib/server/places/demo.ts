import "server-only";

import { featureWords, osmFeatures } from "@/lib/features";
import type { InternalPlace } from "@/lib/server/places/normalize";
import type { PriceLevel, SearchFilters } from "@/lib/types";
import type { VisitTime } from "@/lib/visit-time";

/**
 * DEMO MODE ONLY (PLACES_DEMO_MODE=true).
 * Fictional businesses for previewing the UI without a Google API key.
 * None of this is Google data; names, ratings and phone numbers (555-01xx) are made up.
 * Two entries use national chain names so the "Show chains" toggle can be tested.
 */

interface Seed {
  id: string;
  name: string;
  street: string;
  locality: string;
  zip: string;
  lat: number;
  lng: number;
  primaryType: string;
  typeLabel: string;
  types: string[];
  rating: number | null;
  reviews: number;
  price?: PriceLevel;
  /** [open hour, close hour] in 24h local time, or "24h". */
  hours: [number, number] | "24h";
  /** Closed days, 0 = Monday … 6 = Sunday. */
  closed?: number[];
  phone: string;
  website?: boolean;
  summary?: string;
  tags?: string;
  /** Made-up map tags, read like real ones for the "Good to know" panel. */
  facts?: Record<string, string>;
}

const SEEDS: Seed[] = [
  // Livingston
  { id: "demo-liv-apothecary", name: "Northfield Family Apothecary", street: "214 E Northfield Rd", locality: "Livingston", zip: "07039", lat: 40.7925, lng: -74.319, primaryType: "pharmacy", typeLabel: "Pharmacy", types: ["pharmacy", "health", "store"], rating: 4.8, reviews: 212, hours: [9, 21], phone: "(973) 555-0101", website: true, summary: "Family-run pharmacy known for fast refills and a pharmacist who remembers your name.", tags: "prescriptions vaccines" },
  { id: "demo-liv-bakery", name: "Hearth & Crumb Bakery", street: "61 S Livingston Ave", locality: "Livingston", zip: "07039", lat: 40.787, lng: -74.3265, primaryType: "bakery", typeLabel: "Bakery", types: ["bakery", "cafe", "food", "store"], rating: 4.7, reviews: 389, price: 1, hours: [7, 18], closed: [0], phone: "(973) 555-0102", website: true, summary: "Small-batch sourdough, laminated pastries and seasonal pies baked before sunrise.", tags: "bread croissant pastry cake", facts: { wheelchair: "yes", takeaway: "yes", outdoor_seating: "yes", "payment:credit_cards": "yes" } },
  { id: "demo-liv-pizza", name: "Sal & Rosa's Brick Oven", street: "530 W Mount Pleasant Ave", locality: "Livingston", zip: "07039", lat: 40.8012, lng: -74.3108, primaryType: "pizza_restaurant", typeLabel: "Pizza restaurant", types: ["pizza_restaurant", "italian_restaurant", "restaurant", "food"], rating: 4.6, reviews: 540, price: 2, hours: [11, 22], phone: "(973) 555-0103", website: true, summary: "Wood-fired pies, house-made mozzarella, and a quiet back patio.", tags: "pizza italian" },
  { id: "demo-liv-sushi", name: "Koi Pond Sushi Bar", street: "88 E Mount Pleasant Ave", locality: "Livingston", zip: "07039", lat: 40.7781, lng: -74.3121, primaryType: "sushi_restaurant", typeLabel: "Sushi restaurant", types: ["sushi_restaurant", "japanese_restaurant", "restaurant", "food"], rating: 4.5, reviews: 301, price: 2, hours: [12, 22], phone: "(973) 555-0104", tags: "sushi japanese omakase" },
  { id: "demo-liv-salon", name: "Willow & Shear Hair Studio", street: "19 Hillside Ave", locality: "Livingston", zip: "07039", lat: 40.8105, lng: -74.3248, primaryType: "hair_salon", typeLabel: "Hair salon", types: ["hair_salon", "beauty_salon", "hair_care"], rating: 4.9, reviews: 156, hours: [9, 19], closed: [6], phone: "(973) 555-0105", website: true, tags: "haircut color blowout" },
  { id: "demo-liv-pediatrics", name: "Maple Grove Pediatric Partners", street: "315 E Northfield Rd", locality: "Livingston", zip: "07039", lat: 40.7953, lng: -74.3402, primaryType: "doctor", typeLabel: "Pediatrician", types: ["doctor", "health"], rating: 4.4, reviews: 88, hours: [8, 17], closed: [5, 6], phone: "(973) 555-0106", tags: "pediatrician kids" },
  { id: "demo-liv-cvs", name: "CVS Pharmacy", street: "400 S Livingston Ave", locality: "Livingston", zip: "07039", lat: 40.7902, lng: -74.3001, primaryType: "pharmacy", typeLabel: "Pharmacy", types: ["pharmacy", "drugstore", "store"], rating: 3.4, reviews: 97, hours: [8, 22], phone: "(973) 555-0107" },
  { id: "demo-liv-coffee", name: "Second Shift Coffee", street: "7 Morris Ave", locality: "Livingston", zip: "07039", lat: 40.7988, lng: -74.3205, primaryType: "coffee_shop", typeLabel: "Coffee shop", types: ["coffee_shop", "cafe", "food"], rating: 5.0, reviews: 6, price: 1, hours: [6, 15], phone: "(973) 555-0108", summary: "Brand-new espresso bar from two former line cooks.", tags: "coffee espresso latte" },
  { id: "demo-liv-tailor", name: "Stitch Theory Tailoring", street: "102 W Northfield Rd", locality: "Livingston", zip: "07039", lat: 40.7836, lng: -74.3324, primaryType: "tailor", typeLabel: "Tailor", types: ["tailor", "service"], rating: 4.8, reviews: 64, hours: [10, 18], closed: [6], phone: "(973) 555-0109", tags: "alterations hemming" },
  { id: "demo-liv-urgent", name: "Riverbend Urgent Care", street: "540 W Mount Pleasant Ave", locality: "Livingston", zip: "07039", lat: 40.8064, lng: -74.317, primaryType: "medical_clinic", typeLabel: "Urgent care center", types: ["medical_clinic", "health"], rating: 4.1, reviews: 403, hours: [8, 20], phone: "(973) 555-0110", website: true, tags: "urgent care walk-in" },

  // Millburn & Short Hills
  { id: "demo-mil-cafe", name: "Juniper Lane Café", street: "41 Main St", locality: "Millburn", zip: "07041", lat: 40.7253, lng: -74.3048, primaryType: "cafe", typeLabel: "Café", types: ["cafe", "coffee_shop", "food"], rating: 4.7, reviews: 247, price: 1, hours: [7, 17], phone: "(973) 555-0111", website: true, summary: "Sunny corner café with oat-milk lattes and a famous avocado toast.", tags: "coffee breakfast brunch", facts: { dog: "leashed", internet_access: "wlan", "diet:vegan": "yes" } },
  { id: "demo-mil-bistro", name: "Copper Kettle Bistro", street: "320 Millburn Ave", locality: "Millburn", zip: "07041", lat: 40.724, lng: -74.3021, primaryType: "french_restaurant", typeLabel: "French restaurant", types: ["french_restaurant", "restaurant", "food"], rating: 4.6, reviews: 318, price: 3, hours: [17, 22], closed: [0], phone: "(973) 555-0112", website: true, summary: "Candlelit bistro serving steak frites and a short, smart wine list.", tags: "french dinner date night fine dining" },
  { id: "demo-mil-books", name: "Paper Lantern Books", street: "12 Essex St", locality: "Millburn", zip: "07041", lat: 40.7262, lng: -74.3066, primaryType: "book_store", typeLabel: "Book store", types: ["book_store", "store"], rating: 4.9, reviews: 133, hours: [10, 19], phone: "(973) 555-0113", website: true, tags: "books bookstore kids", facts: { wheelchair: "no" } },
  { id: "demo-mil-market", name: "Fieldstone Market & Provisions", street: "58 Main St", locality: "Millburn", zip: "07041", lat: 40.7228, lng: -74.3087, primaryType: "market", typeLabel: "Market", types: ["market", "grocery_store", "food", "store"], rating: 4.5, reviews: 178, price: 2, hours: [8, 20], phone: "(973) 555-0114", tags: "grocery cheese produce specialty" },
  { id: "demo-mil-nails", name: "Lacquer Lounge Nail Studio", street: "275 Millburn Ave", locality: "Millburn", zip: "07041", lat: 40.7271, lng: -74.3009, primaryType: "nail_salon", typeLabel: "Nail salon", types: ["nail_salon", "beauty_salon"], rating: 4.3, reviews: 92, hours: [10, 19], phone: "(973) 555-0115", tags: "nails manicure pedicure" },
  { id: "demo-mil-starbucks", name: "Starbucks", street: "301 Millburn Ave", locality: "Millburn", zip: "07041", lat: 40.7232, lng: -74.3058, primaryType: "coffee_shop", typeLabel: "Coffee shop", types: ["coffee_shop", "cafe", "food"], rating: 4.1, reviews: 512, price: 2, hours: [5, 21], phone: "(973) 555-0116", tags: "coffee" },
  { id: "demo-mil-chemist", name: "Millburn Corner Chemist", street: "9 Essex St", locality: "Millburn", zip: "07041", lat: 40.7258, lng: -74.3035, primaryType: "pharmacy", typeLabel: "Pharmacy", types: ["pharmacy", "health", "store"], rating: 4.6, reviews: 58, hours: [9, 19], closed: [6], phone: "(973) 555-0117" },
  { id: "demo-sh-boutique", name: "Marigold & Thread Boutique", street: "36 Chatham Rd", locality: "Short Hills", zip: "07078", lat: 40.747, lng: -74.326, primaryType: "clothing_store", typeLabel: "Women's clothing store", types: ["clothing_store", "womens_clothing_store", "store"], rating: 4.8, reviews: 41, price: 3, hours: [10, 18], closed: [6], phone: "(973) 555-0118", website: true, tags: "boutique clothing dresses" },
  { id: "demo-sh-dental", name: "Hollow Oak Dental Studio", street: "5 Hobart Ave", locality: "Short Hills", zip: "07078", lat: 40.7491, lng: -74.3221, primaryType: "dentist", typeLabel: "Dentist", types: ["dentist", "dental_clinic", "health"], rating: 4.9, reviews: 270, hours: [8, 17], closed: [5, 6], phone: "(973) 555-0119", tags: "dentist dental cleaning" },
  { id: "demo-sh-gelato", name: "Gelateria Nonna Bea", street: "22 Chatham Rd", locality: "Short Hills", zip: "07078", lat: 40.744, lng: -74.329, primaryType: "ice_cream_shop", typeLabel: "Ice cream shop", types: ["ice_cream_shop", "dessert_shop", "food"], rating: 4.7, reviews: 8, price: 1, hours: [12, 21], phone: "(973) 555-0120", tags: "gelato ice cream dessert" },

  // West Orange
  { id: "demo-wo-taqueria", name: "Eagle Rock Taqueria", street: "455 Eagle Rock Ave", locality: "West Orange", zip: "07052", lat: 40.7934, lng: -74.2448, primaryType: "mexican_restaurant", typeLabel: "Mexican restaurant", types: ["mexican_restaurant", "taco_restaurant", "restaurant", "food"], rating: 4.5, reviews: 421, price: 1, hours: [11, 22], phone: "(973) 555-0121", tags: "tacos mexican burritos" },
  { id: "demo-wo-medical", name: "Valley Crest Medical Center", street: "1 Valley Crest Dr", locality: "West Orange", zip: "07052", lat: 40.8, lng: -74.26, primaryType: "hospital", typeLabel: "Hospital", types: ["hospital", "general_hospital", "health"], rating: 3.9, reviews: 1204, hours: "24h", phone: "(973) 555-0122", website: true, tags: "hospital emergency" },
  { id: "demo-wo-barber", name: "Gold Pole Barbers", street: "60 Main St", locality: "West Orange", zip: "07052", lat: 40.7905, lng: -74.2531, primaryType: "barber_shop", typeLabel: "Barber shop", types: ["barber_shop", "hair_care"], rating: 4.8, reviews: 310, price: 1, hours: [9, 19], closed: [0], phone: "(973) 555-0123", tags: "barber haircut fade shave" },
  { id: "demo-wo-cleaners", name: "Pleasant Valley Cleaners", street: "212 Pleasant Valley Way", locality: "West Orange", zip: "07052", lat: 40.795, lng: -74.233, primaryType: "laundry", typeLabel: "Dry cleaner", types: ["laundry", "service"], rating: 4.2, reviews: 77, hours: [7, 19], closed: [6], phone: "(973) 555-0124", tags: "dry cleaning cleaners laundry" },

  // Roseland
  { id: "demo-ros-deli", name: "Harrison Ave Deli & Grill", street: "120 Harrison Ave", locality: "Roseland", zip: "07068", lat: 40.819, lng: -74.2965, primaryType: "deli", typeLabel: "Deli", types: ["deli", "sandwich_shop", "restaurant", "food"], rating: 4.4, reviews: 263, price: 1, hours: [6, 16], phone: "(973) 555-0125", tags: "sandwich deli breakfast" },
  { id: "demo-ros-florist", name: "Bloom Theory Florals", street: "88 Eagle Rock Ave", locality: "Roseland", zip: "07068", lat: 40.8227, lng: -74.2901, primaryType: "florist", typeLabel: "Florist", types: ["florist", "store"], rating: 4.9, reviews: 19, hours: [9, 17], closed: [6], phone: "(973) 555-0126", website: true, tags: "flowers florist bouquets" },
  { id: "demo-ros-grocer", name: "Greenleaf Organic Grocer", street: "30 Livingston Ave", locality: "Roseland", zip: "07068", lat: 40.8172, lng: -74.3004, primaryType: "grocery_store", typeLabel: "Grocery store", types: ["grocery_store", "health_food_store", "food", "store"], rating: 4.3, reviews: 140, price: 2, hours: [8, 21], phone: "(973) 555-0127", tags: "organic grocery produce" },

  // Maplewood
  { id: "demo-map-ramen", name: "Springfield Ave Ramen House", street: "1840 Springfield Ave", locality: "Maplewood", zip: "07040", lat: 40.7329, lng: -74.2699, primaryType: "ramen_restaurant", typeLabel: "Ramen restaurant", types: ["ramen_restaurant", "japanese_restaurant", "restaurant", "food"], rating: 4.6, reviews: 287, price: 2, hours: [12, 22], closed: [1], phone: "(973) 555-0128", tags: "ramen noodles japanese" },
  { id: "demo-map-bakehouse", name: "Maple & Rye Bakehouse", street: "160 Maplewood Ave", locality: "Maplewood", zip: "07040", lat: 40.7299, lng: -74.2748, primaryType: "bakery", typeLabel: "Bakery", types: ["bakery", "cafe", "food", "store"], rating: 4.8, reviews: 452, price: 1, hours: [7, 16], phone: "(973) 555-0129", website: true, summary: "Rye loaves, cardamom buns and the best morning line in town.", tags: "bread pastry bagels" },
  { id: "demo-map-vet", name: "Tails Up Veterinary Clinic", street: "2010 Springfield Ave", locality: "Maplewood", zip: "07040", lat: 40.727, lng: -74.281, primaryType: "veterinary_care", typeLabel: "Veterinarian", types: ["veterinary_care", "service"], rating: 4.7, reviews: 199, hours: [8, 18], closed: [6], phone: "(973) 555-0130", tags: "vet veterinarian pets" },
  { id: "demo-map-toys", name: "Wooden Robot Toy Shop", street: "175 Maplewood Ave", locality: "Maplewood", zip: "07040", lat: 40.734, lng: -74.277, primaryType: "toy_store", typeLabel: "Toy store", types: ["toy_store", "store"], rating: 4.9, reviews: 88, price: 2, hours: [10, 18], phone: "(973) 555-0131", tags: "toys games kids" },
  { id: "demo-map-laundromat", name: "Fresh Fold Laundromat", street: "1905 Springfield Ave", locality: "Maplewood", zip: "07040", lat: 40.735, lng: -74.265, primaryType: "laundry", typeLabel: "Laundromat", types: ["laundry", "service"], rating: null, reviews: 0, hours: [7, 22], phone: "(973) 555-0132", tags: "laundry laundromat wash fold" },
];

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const fmtHour = (h: number) => {
  const hour = h % 24;
  const suffix = hour >= 12 ? "PM" : "AM";
  return `${hour % 12 === 0 ? 12 : hour % 12}:00 ${suffix}`;
};

/** Current weekday (0 = Monday) and minutes past midnight in New Jersey. */
function newJerseyClock(now: Date): { day: number; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const day = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday"));
  return { day, minutes: (Number(get("hour")) % 24) * 60 + Number(get("minute")) };
}

function openState(seed: Seed, now: Date): InternalPlace["open"] {
  if (seed.hours === "24h") return { openNow: true, nextChange: null };
  const [open, close] = seed.hours;
  const closed = seed.closed ?? [];
  const { day, minutes } = newJerseyClock(now);
  const isOpen = !closed.includes(day) && minutes >= open * 60 && minutes < close * 60;
  let untilChange: number | null = null;
  if (isOpen) {
    untilChange = close * 60 - minutes;
  } else {
    for (let d = 0; d < 8; d++) {
      const weekday = (day + d) % 7;
      if (closed.includes(weekday)) continue;
      if (d === 0 && minutes >= open * 60) continue;
      untilChange = d * 1440 + open * 60 - minutes;
      break;
    }
  }
  return {
    openNow: isOpen,
    nextChange: untilChange === null ? null : new Date(now.getTime() + untilChange * 60_000).toISOString(),
  };
}

function toInternal(seed: Seed, now: Date): InternalPlace {
  const hours = DAYS.map((d, i) =>
    seed.hours === "24h"
      ? `${d}: Open 24 hours`
      : seed.closed?.includes(i)
        ? `${d}: Closed`
        : `${d}: ${fmtHour(seed.hours[0])} – ${fmtHour(seed.hours[1])}`,
  );
  return {
    id: seed.id,
    name: seed.name,
    address: `${seed.street}, ${seed.locality}`,
    fullAddress: `${seed.street}, ${seed.locality}, NJ ${seed.zip}, USA`,
    location: { lat: seed.lat, lng: seed.lng },
    rating: seed.rating,
    reviewCount: seed.reviews,
    priceLevel: seed.price ?? null,
    typeLabel: seed.typeLabel,
    locality: seed.locality,
    open: openState(seed, now),
    phone: seed.phone,
    website: seed.website ? "https://example.com/" : null,
    mapsUrl: null,
    photo: null,
    photos: [],
    summary: seed.summary ?? null,
    features: osmFeatures(seed.facts ?? {}),
    hours,
    temporarilyClosed: false,
    types: seed.types,
    primaryType: seed.primaryType,
    postalCode: seed.zip,
    county: "Essex County",
    businessStatus: "OPERATIONAL",
  };
}

const stem = (w: string) => w.toLowerCase().replace(/(?:es|s)$/, "");

/** Keyword match over name, type and tags; every word must match somewhere. */
export function demoSearch(f: SearchFilters, visit: VisitTime | null = null): InternalPlace[] {
  const now = new Date();
  const words = f.keyword.split(/\s+/).filter(Boolean).map(stem);
  return SEEDS.filter((s) => {
    if (visit && s.hours !== "24h" &&
      (s.closed?.includes(visit.day) || visit.minutes < s.hours[0] * 60 || visit.minutes >= s.hours[1] * 60)) return false;
    if (!words.length) return true;
    const hay = `${s.name} ${s.typeLabel} ${s.types.join(" ").replace(/_/g, " ")} ${s.tags ?? ""} ${featureWords(osmFeatures(s.facts ?? {}))}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  }).map((s) => toInternal(s, now));
}

export function demoDetails(id: string): InternalPlace | null {
  const seed = SEEDS.find((s) => s.id === id);
  return seed ? toInternal(seed, new Date()) : null;
}
