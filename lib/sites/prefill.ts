/**
 * The owner-facing form: plain strings in the inputs, converted to the strict
 * IntakeFacts the server expects. Also prefills the form from the business's
 * existing listing, so the owner confirms facts instead of retyping them.
 *
 * Nothing here is trusted by the server: it validates the same schema again.
 * Pure, with no server-only imports.
 */
import {
  DAYS,
  intakeFactsSchema,
  type Day,
  type IntakeFacts,
  type SiteCategory,
} from "./schemas.ts";
import { templateForDirectoryCategory } from "./templates.ts";

export interface HoursRow {
  mode: "unset" | "open" | "closed";
  open: string;
  close: string;
}

export interface FormState {
  businessName: string;
  category: SiteCategory;
  tagline: string;
  about: string;
  established: string;
  phone: string;
  email: string;
  street: string;
  town: string;
  zip: string;
  hours: Record<Day, HoursRow>;
  services: { name: string; price: string; description: string }[];
  photos: { id: string; alt: string }[];
  facebookUrl: string;
  instagramUrl: string;
  actionUrl: string;
  accentColor: string;
}

export const emptyHours = (): Record<Day, HoursRow> =>
  Object.fromEntries(DAYS.map((d) => [d, { mode: "unset", open: "09:00", close: "17:00" }])) as Record<Day, HoursRow>;

export function emptyForm(): FormState {
  return {
    businessName: "",
    category: "retail",
    tagline: "",
    about: "",
    established: "",
    phone: "",
    email: "",
    street: "",
    town: "",
    zip: "",
    hours: emptyHours(),
    services: [],
    photos: [],
    facebookUrl: "",
    instagramUrl: "",
    actionUrl: "",
    accentColor: "",
  };
}

/** "9:00 AM" / "12 PM" → "09:00" */
export function to24h(text: string): string | null {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*([AaPp])\.?[Mm]\.?$/.exec(text.trim());
  if (!m) return null;
  let h = Number(m[1]) % 12;
  if (m[3].toLowerCase() === "p") h += 12;
  const min = Number(m[2] ?? "0");
  if (min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

const DAY_BY_NAME: Record<string, Day> = {
  monday: "mon", tuesday: "tue", wednesday: "wed", thursday: "thu", friday: "fri", saturday: "sat", sunday: "sun",
};

/** Reads listing lines like "Monday: 9:00 AM – 5:00 PM". Anything unclear is left for the owner. */
export function parseHoursLines(lines: string[] | null | undefined): Record<Day, HoursRow> {
  const hours = emptyHours();
  for (const line of lines ?? []) {
    const m = /^([A-Za-z]+):\s*(.+)$/.exec(line.trim());
    const day = m ? DAY_BY_NAME[m[1].toLowerCase()] : undefined;
    if (!m || !day) continue;
    const value = m[2].trim();
    if (/^closed$/i.test(value)) {
      hours[day] = { mode: "closed", open: "09:00", close: "17:00" };
      continue;
    }
    // Split shifts and 24-hour days are not guessed at.
    const range = /^(.+?)\s*[–-]\s*(.+)$/.exec(value);
    if (!range || value.includes(",")) continue;
    const open = to24h(range[1]);
    const close = to24h(range[2]);
    if (open && close) hours[day] = { mode: "open", open, close };
  }
  return hours;
}

/**
 * "12 Main St, Millburn, NJ 07041" (or "..., NJ 07041, USA") → street, town, zip.
 * Missing parts stay empty for the owner to fill in.
 */
export function parseAddress(full: string | null | undefined): { street: string; town: string; zip: string } {
  const parts = (full ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p && !/^(USA|US|United States( of America)?)$/i.test(p));
  const stateZip = parts.find((p) => /^NJ\s+\d{5}(-\d{4})?$/.test(p));
  const zip = (stateZip ?? parts[parts.length - 1] ?? "").match(/\b(\d{5})(?:-\d{4})?$/)?.[1] ?? "";
  const withoutState = parts.filter((p) => !/^(NJ|New Jersey)(\s+\d{5}(-\d{4})?)?$/i.test(p));
  if (withoutState.length >= 2) return { street: withoutState[0], town: withoutState[1], zip };
  return { street: "", town: withoutState[0] ?? "", zip };
}

export function formatPhoneInput(phone: string | null | undefined): string {
  const digits = (phone ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return digits.length === 10 ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : "";
}

interface PlaceLike {
  name: string;
  categoryId: string | null;
  phone: string | null;
  fullAddress: string;
  hours?: string[] | null;
  summary?: string | null;
}

export function prefillFromPlace(place: PlaceLike): FormState {
  const addr = parseAddress(place.fullAddress);
  return {
    ...emptyForm(),
    businessName: place.name,
    category: templateForDirectoryCategory(place.categoryId),
    phone: formatPhoneInput(place.phone),
    about: place.summary?.trim() ?? "",
    ...addr,
    hours: parseHoursLines(place.hours),
  };
}

/** What the server schema wants. Empty strings are dropped so optional fields stay optional. */
export function formToFactsInput(form: FormState): unknown {
  const blank = (s: string) => (s.trim() === "" ? undefined : s.trim());
  const hours = DAYS.flatMap((d): Record<string, unknown>[] => {
    const row = form.hours[d];
    if (row.mode === "unset") return [];
    return row.mode === "closed" ? [{ day: d, closed: true }] : [{ day: d, open: row.open, close: row.close }];
  });
  const hasAddress = [form.street, form.town, form.zip].some((s) => s.trim());
  return {
    businessName: form.businessName,
    category: form.category,
    tagline: blank(form.tagline),
    about: blank(form.about),
    established: blank(form.established),
    phone: blank(form.phone),
    email: blank(form.email),
    address: hasAddress ? { street: form.street, town: form.town, state: "NJ", zip: form.zip.trim() } : undefined,
    hours: hours.length ? hours : undefined,
    services: form.services
      .filter((s) => s.name.trim() || s.price.trim() || s.description.trim())
      .map((s) => ({ name: s.name, price: blank(s.price), description: blank(s.description) })),
    photos: form.photos,
    facebookUrl: blank(form.facebookUrl),
    instagramUrl: blank(form.instagramUrl),
    actionUrl: blank(form.actionUrl),
    accentColor: blank(form.accentColor),
  };
}

export type FormValidation = { ok: true; facts: IntakeFacts } | { ok: false; errors: Record<string, string> };

/** Validates with the same schema the server uses. Errors are keyed like "services.0.price". */
export function validateForm(form: FormState): FormValidation {
  const parsed = intakeFactsSchema.safeParse(formToFactsInput(form));
  if (parsed.success) return { ok: true, facts: parsed.data };
  const errors: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path.join(".");
    errors[key] ??= issue.message;
  }
  return { ok: false, errors };
}

export function factsToForm(facts: IntakeFacts): FormState {
  const hours = emptyHours();
  for (const h of facts.hours ?? []) {
    hours[h.day] = h.closed ? { mode: "closed", open: "09:00", close: "17:00" } : { mode: "open", open: h.open ?? "09:00", close: h.close ?? "17:00" };
  }
  return {
    businessName: facts.businessName,
    category: facts.category,
    tagline: facts.tagline ?? "",
    about: facts.about ?? "",
    established: facts.established ? String(facts.established) : "",
    phone: facts.phone ?? "",
    email: facts.email ?? "",
    street: facts.address?.street ?? "",
    town: facts.address?.town ?? "",
    zip: facts.address?.zip ?? "",
    hours,
    services: facts.services.map((s) => ({ name: s.name, price: s.price ?? "", description: s.description ?? "" })),
    photos: facts.photos,
    facebookUrl: facts.facebookUrl ?? "",
    instagramUrl: facts.instagramUrl ?? "",
    actionUrl: facts.actionUrl ?? "",
    accentColor: facts.accentColor ?? "",
  };
}

export const CATEGORY_CHOICES: { value: SiteCategory; label: string }[] = [
  { value: "restaurant", label: "Restaurant, café or bakery" },
  { value: "salon", label: "Salon or barber" },
  { value: "repair", label: "Repair or home service" },
  { value: "medical", label: "Medical or dental office" },
  { value: "retail", label: "Shop or boutique" },
];

