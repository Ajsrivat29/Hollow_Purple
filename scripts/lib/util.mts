import { normalizeBusinessName } from "../../config/chains.ts";
import { stripTrackingParams } from "../../lib/server/places/url-clean.ts";

export { normalizeBusinessName };
export { distanceMeters } from "../../lib/distance.ts";

export interface LatLng {
  lat: number;
  lng: number;
}

function bigrams(text: string): string[] {
  const t = ` ${text} `;
  const out: string[] = [];
  for (let i = 0; i < t.length - 1; i++) out.push(t.slice(i, i + 2));
  return out;
}

/** Sørensen–Dice similarity of two already-normalized names, 0..1. */
export function nameSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b) return 0;
  const counts = new Map<string, number>();
  for (const g of bigrams(a)) counts.set(g, (counts.get(g) ?? 0) + 1);
  let overlap = 0;
  for (const g of bigrams(b)) {
    const n = counts.get(g) ?? 0;
    if (n > 0) {
      overlap++;
      counts.set(g, n - 1);
    }
  }
  return (2 * overlap) / (bigrams(a).length + bigrams(b).length);
}

/** "+1 973-555-0101" → "(973) 555-0101". Other formats stay as listed. */
export function formatPhone(raw: string | undefined): string | null {
  const value = raw?.split(";")[0].trim();
  if (!value || !/\d{3}/.test(value)) return null;
  const digits = value.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return digits.length === 10 ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : value;
}

/** Only plain web links get through. Anyone can edit map data. */
export function safeWebUrl(raw: string | undefined): string | null {
  const value = raw?.split(";")[0].trim();
  if (!value) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`;
  try {
    const url = new URL(withScheme);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || !url.hostname.includes(".")) return null;
    stripTrackingParams(url);
    return url.href;
  } catch {
    return null;
  }
}

const STREET_WORDS: Record<string, string> = {
  street: "st", avenue: "ave", road: "rd", boulevard: "blvd", drive: "dr", lane: "ln", place: "pl",
  court: "ct", highway: "hwy", parkway: "pkwy", terrace: "ter", north: "n", south: "s", east: "e", west: "w",
};

/** "12 Main Street" and "12 main st." compare equal. */
export function normalizeAddress(address: string | null): string {
  if (!address) return "";
  return address
    .toLowerCase()
    .replace(/[.,#]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => STREET_WORDS[w] ?? w)
    .join(" ");
}

export function pad(text: string | number, width: number, right = false): string {
  const s = String(text);
  return right ? s.padStart(width) : s.padEnd(width);
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
