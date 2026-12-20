/**
 * "Will it be open when I get there?" Combines what a listing says about its hours (open now, and the
 * moment that changes) with the estimated drive. Nothing is guessed: if the listing doesn't say,
 * there is no answer, and the page shows nothing rather than a hopeful badge.
 *
 * It only reads the NEXT change, so it never claims to know about a place that closes and reopens
 * again before the visitor arrives. Adapted from the `edwin` branch.
 */
import type { OpenState } from "@/lib/types";

export type ArrivalTone = "good" | "warn" | "bad";

export interface ArrivalCheck {
  tone: ArrivalTone;
  /** Short and plain, e.g. "Open when you arrive". */
  label: string;
  /** The fact behind it, e.g. "Closes at 6:00 PM". */
  detail: string | null;
}

/** Closing within this long after arrival is worth a warning. */
const TIGHT_MINUTES = 30;
const MINUTE = 60_000;
const ZONE = "America/New_York";

const dayOf = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: ZONE, dateStyle: "short" }).format(d);

/** "6:00 PM", with the weekday when it isn't today: "Mon 9:00 AM". */
function when(d: Date, now: Date): string {
  const time = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hour: "numeric", minute: "2-digit" }).format(d);
  return dayOf(d) === dayOf(now) ? time : `${new Intl.DateTimeFormat("en-US", { timeZone: ZONE, weekday: "short" }).format(d)} ${time}`;
}

export function arrivalCheck(open: OpenState, driveMinutes: number, now = new Date()): ArrivalCheck | null {
  if (open.openNow === null || !Number.isFinite(driveMinutes) || driveMinutes < 0) return null;

  const arrive = now.getTime() + driveMinutes * MINUTE;
  const change = open.nextChange ? Date.parse(open.nextChange) : Number.NaN;
  const known = !Number.isNaN(change);
  // A change that is already past means this listing is stale: say nothing.
  if (known && change <= now.getTime()) return null;

  if (open.openNow) {
    // No closing time listed (open 24 hours, or the source doesn't say when it closes).
    if (!known) return { tone: "good", label: "Open when you arrive", detail: null };
    const closes = when(new Date(change), now);
    if (arrive >= change) return { tone: "bad", label: "Closes before you get there", detail: `Closes at ${closes}` };
    if (change - arrive <= TIGHT_MINUTES * MINUTE) return { tone: "warn", label: "Closing soon after you arrive", detail: `Closes at ${closes}` };
    return { tone: "good", label: "Open when you arrive", detail: `Open until ${closes}` };
  }

  // Closed right now: only useful if we know when it opens.
  if (!known) return null;
  const opens = when(new Date(change), now);
  return arrive < change
    ? { tone: "bad", label: "Closed when you arrive", detail: `Opens at ${opens}` }
    : { tone: "good", label: "Should be open by the time you arrive", detail: `Opens at ${opens}` };
}
