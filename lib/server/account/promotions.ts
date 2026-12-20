/**
 * Promotions an owner puts on their listing. They live on the business's own
 * record, so they end with the claim, and the public sees them only while that
 * claim stands (and, where claim review is on, has been approved).
 */
import { randomBytes } from "node:crypto";

import { PROMOTION_LIMITS, type Promotion, type SiteRecord } from "../../sites/schemas.ts";
import type { Offer } from "../../types.ts";
import { awaitsReview, hasOwner } from "./ownership.ts";

const NJ = "America/New_York";

/** "YYYY-MM-DD" for the day it currently is in New Jersey. */
export const dayInNewJersey = (now: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: NJ }).format(now);

/** The last second of a New Jersey day, as an ISO instant, or null if the date doesn't exist. */
export function endOfDayInNewJersey(day: string): string | null {
  const [y, m, d] = day.split("-").map(Number);
  const wall = Date.UTC(y, m - 1, d, 23, 59, 59);
  if (new Date(wall).toISOString().slice(0, 10) !== day) return null; // such as 30 February
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone: NJ, hour: "2-digit", hourCycle: "h23" });
  // New Jersey is 5 hours behind UTC in winter and 4 in summer. One of the two reads 23:00 there.
  for (const hours of [5, 4]) {
    const instant = new Date(wall + hours * 3_600_000);
    if (dayInNewJersey(instant) === day && clock.format(instant) === "23") return instant.toISOString();
  }
  return null;
}

export const newPromotionId = () => randomBytes(8).toString("hex");

export const isRunning = (promotion: Promotion, now: number) => Date.parse(promotion.expiresAt) > now;

/** What the directory shows for this business from its owner. */
export function publicPromotions(record: SiteRecord, opts: { claimReview: boolean; now: number }): Offer[] {
  if (!hasOwner(record) || awaitsReview(record, opts.claimReview)) return [];
  return record.promotions
    .filter((p) => isRunning(p, opts.now))
    .slice(0, PROMOTION_LIMITS.perBusiness)
    .map(({ title, description, code, expiresAt }) => ({ title, description, expiresAt, ...(code ? { code } : {}), fromOwner: true }));
}
