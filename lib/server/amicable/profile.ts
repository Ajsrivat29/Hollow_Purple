/**
 * Turns what Essex Local knows about a business into Amicable's business
 * profile. Ours is the source: a field follows it until the owner types their own
 * in Settings.
 */
import { BUSINESS_CATEGORIES, TOOL_BY_ID, type Hours, type Weekday } from "../../../amicable-embedded/shared/platform";

export interface KnownBusiness {
  name: string;
  /** Our directory category, such as "restaurants" or "salons". */
  categoryId: string | null;
  about: string | null;
  address: string | null;
  town: string | null;
  phone: string | null;
  /** "Monday: 9:00 AM – 5:00 PM", one per day. */
  hours: string[];
  services: { name: string; price: string | null }[];
  website: string | null;
}

const CATEGORY: Record<string, string> = {
  restaurants: "restaurant",
  restaurant: "restaurant",
  cafes: "restaurant",
  cafe: "restaurant",
  salons: "beauty",
  salon: "beauty",
  groceries: "retail",
  retail: "retail",
  pharmacies: "retail",
  doctors: "professional",
  hospitals: "professional",
  services: "professional",
};

export function categoriesFor(categoryId: string | null): string[] {
  const id = (categoryId && CATEGORY[categoryId]) || "other";
  return BUSINESS_CATEGORIES.some((c) => c.id === id) ? [id] : [];
}

/** Customers reach these, so each stays off until the owner turns it on. */
const OWNER_TURNS_ON = new Set(["web_chat", "ai_receptionist", "online_ordering"]);
const EVERYONE = ["inbox", "tasks", "appointments", "customers", "documents", "doc_generator", "email_assistant", "marketing", "upsell", "insights", "daily_briefing", "invoices", "expenses"];

/** What a new business starts with: the recommendations for its kind, plus the everyday tools. */
export function startingTools(categories: string[]): string[] {
  const recommended = BUSINESS_CATEGORIES.filter((c) => categories.includes(c.id)).flatMap((c) => c.recommended);
  return [...new Set([...recommended, ...EVERYONE])].filter((id) => TOOL_BY_ID.has(id) && !OWNER_TURNS_ON.has(id));
}

const DAY: Record<string, Weekday> = { monday: "mon", tuesday: "tue", wednesday: "wed", thursday: "thu", friday: "fri", saturday: "sat", sunday: "sun" };

/** "9", "9:30 PM" → "09:00", "21:30". A missing AM or PM is taken from the other end of the range. */
function clock(text: string, fallback: string | null): { time: string; half: string | null } | null {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*([ap])?\.?\s*(?:m\.?)?$/i.exec(text.trim());
  if (!m) return null;
  const half = m[3]?.toLowerCase() ?? fallback;
  let hour = Number(m[1]);
  const minute = Number(m[2] ?? 0);
  if (half) hour = (hour % 12) + (half === "p" ? 12 : 0);
  if (hour > 24 || minute > 59) return null;
  return { time: `${String(Math.min(hour, 23)).padStart(2, "0")}:${String(hour === 24 ? 59 : minute).padStart(2, "0")}`, half: m[3]?.toLowerCase() ?? null };
}

/**
 * Null when none of the lines could be read, so nothing is made up. A day that
 * isn't listed is shown as closed.
 */
export function hoursFrom(lines: string[]): Hours | null {
  const hours: Hours = { mon: null, tue: null, wed: null, thu: null, fri: null, sat: null, sun: null };
  let read = 0;
  for (const line of lines) {
    const at = line.indexOf(":");
    const day = DAY[line.slice(0, at).trim().toLowerCase()];
    if (!day) continue;
    const value = line.slice(at + 1).replace(/[   ]/g, " ").trim();
    if (/^closed$/i.test(value)) {
      read += 1;
      continue;
    }
    if (/24\s*hours/i.test(value)) {
      hours[day] = { open: "00:00", close: "23:59" };
      read += 1;
      continue;
    }
    // Several spans in a day ("11 AM – 2 PM, 5 – 9 PM"): from the first opening to the last close.
    const spans = value.split(",").map((s) => s.split(/\s*(?:–|—|-|\bto\b)\s*/));
    const first = spans[0];
    const last = spans[spans.length - 1];
    if (first.length !== 2 || last.length !== 2) continue;
    const close = clock(last[1], null);
    const open = clock(first[0], close?.half ?? null);
    if (!open || !close) continue;
    hours[day] = { open: open.time, close: close.time };
    read += 1;
  }
  return read ? hours : null;
}

export function servicesText(services: KnownBusiness["services"]): string | null {
  const lines = services.map((s) => (s.price ? `${s.name}: ${s.price}` : s.name));
  return lines.length ? lines.join("\n").slice(0, 2000) : null;
}

/** Amicable writes "address, city" side by side, so the town is taken out of the street address. */
function streetAndTown(address: string | null, town: string | null) {
  const at = address && town ? address.toLowerCase().indexOf(`, ${town.toLowerCase()}`) : -1;
  if (at < 0) return { address, city: town };
  const state = /^,\s*([A-Z]{2})\b/.exec(address!.slice(at + town!.length + 2))?.[1];
  return { address: address!.slice(0, at), city: state ? `${town}, ${state}` : town };
}

/** The fields that follow our records, in the shape Amicable's profile update takes. */
export function profileFields(known: KnownBusiness) {
  const hours = hoursFrom(known.hours);
  const { address, city } = streetAndTown(known.address, known.town);
  return {
    name: known.name.slice(0, 80),
    description: known.about?.slice(0, 1000) ?? null,
    services: servicesText(known.services),
    address: address?.slice(0, 200) ?? null,
    city: city?.slice(0, 100) ?? null,
    phone: known.phone?.slice(0, 30) ?? null,
    website: known.website?.slice(0, 200) ?? null,
    ...(hours ? { hours } : {}),
  };
}
