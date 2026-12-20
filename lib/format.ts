import { CATEGORY_BY_ID } from "@/config/categories";
import { DIRECTORY_PLACE_ID } from "@/lib/directory-place-id";
import type { OpenState, PlacePhoto, PlaceSummary, PriceLevel } from "@/lib/types";

const TZ = "America/New_York";

export const priceLabel = (level: PriceLevel | null) => (level ? "$".repeat(level) : null);

export const PRICE_NAMES: Record<PriceLevel, string> = {
  1: "Inexpensive",
  2: "Moderate",
  3: "Expensive",
  4: "Very expensive",
};

function formatTime(iso: string, now: Date): string {
  const date = new Date(iso);
  const time = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" })
    .format(date)
    .replace(":00", "");
  const dayFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short" });
  const sameDay = dayFmt.format(date) === dayFmt.format(now);
  const hoursAway = (date.getTime() - now.getTime()) / 3_600_000;
  if (sameDay && hoursAway < 24) return time;
  if (hoursAway < 48 && dayFmt.format(new Date(now.getTime() + 86_400_000)) === dayFmt.format(date)) {
    return `${time} tomorrow`;
  }
  return `${dayFmt.format(date)} ${time}`;
}

/** "Open · Closes 9 PM" / "Closed · Opens 7 AM" / null when unknown. */
export function openStatus(open: OpenState, now = new Date()): { label: string; detail: string | null; isOpen: boolean } | null {
  if (open.openNow === null) return null;
  let detail: string | null = null;
  if (open.nextChange) {
    const t = formatTime(open.nextChange, now);
    detail = open.openNow ? `Closes ${t}` : `Opens ${t}`;
  }
  return { label: open.openNow ? "Open" : "Closed", detail, isOpen: open.openNow };
}

export function directionsUrl(p: Pick<PlaceSummary, "id" | "name" | "fullAddress" | "location">): string {
  const params = new URLSearchParams({ api: "1" });
  if (p.id.startsWith("demo-") || DIRECTORY_PLACE_ID.test(p.id)) {
    params.set("destination", `${p.location.lat},${p.location.lng}`);
  } else {
    params.set("destination", `${p.name}, ${p.fullAddress}`);
    params.set("destination_place_id", p.id);
  }
  return `https://www.google.com/maps/dir/?${params}`;
}

export const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, "")}`;

export function websiteHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export const photoSrc = (photo: PlacePhoto, width: number) =>
  photo.imageUrl ?? `/api/photo?name=${encodeURIComponent(photo.name)}&w=${width}`;

export function categoryLabel(p: Pick<PlaceSummary, "typeLabel" | "categoryId">): string | null {
  return p.typeLabel ?? (p.categoryId ? CATEGORY_BY_ID[p.categoryId].label : null);
}

export function formatExpiry(iso: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: TZ, month: "short", day: "numeric", year: "numeric" }).format(
    new Date(iso),
  );
}

export const formatCount = (n: number) => new Intl.NumberFormat("en-US").format(n);

/** Index of today in Google's Monday-first weekdayDescriptions. */
export function todayIndex(now = new Date()): number {
  const day = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short" }).format(now);
  return ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(day);
}
