/**
 * How the owner's facts are shown on a page. The renderer and the checks both
 * use these, so "what we print" and "what we verify" can never drift apart.
 * No server-only imports.
 */
import { DAYS, DAY_LABELS, type Day, type HoursEntry, type IntakeFacts } from "./schemas.ts";

export function phoneDigits(phone: string): string {
  return phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
}

/** "973-555-0101" → "(973) 555-0101" */
export function displayPhone(phone: string): string {
  const d = phoneDigits(phone);
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

export function telHref(phone: string): string {
  return `tel:+1${phoneDigits(phone)}`;
}

/** "17:30" → "5:30 PM" */
export function displayTime(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const suffix = h >= 12 ? "PM" : "AM";
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, "0")} ${suffix}`;
}

/** "Monday" → "9:00 AM – 5:00 PM" or "Closed". */
export function displayHoursRange(entry: HoursEntry): string {
  if (entry.closed || !entry.open || !entry.close) return "Closed";
  return `${displayTime(entry.open)} – ${displayTime(entry.close)}`;
}

/** Entries in Monday-first order, one per day (the last one given wins). */
export function orderedHours(hours: IntakeFacts["hours"]): { day: Day; label: string; range: string }[] {
  const byDay = new Map<Day, HoursEntry>();
  for (const h of hours ?? []) byDay.set(h.day, h);
  return DAYS.filter((d) => byDay.has(d)).map((d) => ({
    day: d,
    label: DAY_LABELS[d],
    range: displayHoursRange(byDay.get(d)!),
  }));
}

export function displayAddress(address: NonNullable<IntakeFacts["address"]>): string {
  return `${address.street}, ${address.town}, ${address.state} ${address.zip}`;
}

export function directionsHref(address: NonNullable<IntakeFacts["address"]>): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(displayAddress(address))}`;
}

/** Every owner-written string, joined. The claim and number checks treat this as "allowed text". */
export function factsText(facts: IntakeFacts): string {
  const parts: string[] = [facts.businessName, facts.tagline ?? "", facts.about ?? "", facts.email ?? ""];
  if (facts.established) parts.push(String(facts.established));
  if (facts.phone) parts.push(facts.phone, displayPhone(facts.phone));
  if (facts.address) parts.push(facts.address.street, facts.address.town, facts.address.zip, displayAddress(facts.address));
  for (const s of facts.services) parts.push(s.name, s.description ?? "", s.price ?? "");
  for (const p of facts.photos) parts.push(p.alt);
  if (facts.logo) parts.push(facts.logo.alt);
  for (const h of orderedHours(facts.hours)) parts.push(h.label, h.range);
  return parts.join("\n");
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Where an uploaded photo is served. The id is a content hash, so it cannot be guessed. */
export function assetUrlFor(businessId: string, photoId: string): string {
  return `/b/assets/${businessId}/${photoId}`;
}
