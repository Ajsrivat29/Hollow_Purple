/**
 * The one shape all analytics data takes, whatever it came from:
 * which business, when, which source, which metric, and how much.
 *
 *   foot_traffic  visit             value = people            who = customer
 *   pos           sale              value = dollars           who = customer
 *   reviews       review            value = stars (1–5)       text
 *   web           page_view         value = 1                 who = visitor, page, referrer
 *   web           action_click      value = 1                 action, page
 *   promotions    promo_view        value = 1                 promoId
 *   promotions    promo_redemption  value = times redeemed    promoId, amount = dollars
 */
import { z } from "zod";

import { SOURCE_IDS } from "../../analytics/types.ts";
import { businessIdSchema } from "../../sites/schemas.ts";

export const METRICS = ["visit", "sale", "review", "page_view", "action_click", "promo_view", "promo_redemption"] as const;

export const metricRowSchema = z.object({
  business_id: businessIdSchema,
  ts: z.number().int().positive(),
  source: z.enum(SOURCE_IDS),
  metric: z.enum(METRICS),
  value: z.number().min(0).max(10_000_000),
  origin: z.enum(["live", "upload", "demo"]),
  who: z.string().max(64).optional(),
  page: z.enum(["listing", "website"]).optional(),
  referrer: z.string().max(80).optional(),
  action: z.enum(["call", "directions", "order"]).optional(),
  promoId: z.string().max(32).optional(),
  amount: z.number().min(0).max(10_000_000).optional(),
  text: z.string().max(600).optional(),
});

export type MetricRow = z.infer<typeof metricRowSchema>;

/** Free text from outside: no control or direction-changing characters, one line, bounded. */
export const cleanReviewText = (text: string) =>
  text
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 600);
