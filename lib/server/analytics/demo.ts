/**
 * DEMO DATA GENERATOR. Everything made here is invented, for fictional
 * businesses only, and every row is marked origin "demo" so the dashboard can
 * say so. It is used only for businesses that `npm run analytics:seed` marked
 * as demos; a real claimed business never gets generated numbers.
 *
 * Rows are generated from a seed made of the business and the day, so the same
 * day always has the same numbers and "today" fills in as the day goes on.
 */
import { createHash } from "node:crypto";

import type { SourceId } from "../../analytics/types.ts";
import type { MetricRow } from "./rows.ts";
import type { DemoPromo, Group } from "./store.ts";
import { addDays, dayList, daysInclusive, instantOf, weekdayOf } from "./time.ts";

export interface DemoSpec {
  key: string;
  name: string;
  group: Group;
  open: number;
  close: number;
  /** 0 = Monday. */
  closed: number[];
  dailyVisits: number;
  /** Monday … Sunday. */
  weekdays: number[];
  /** Hours that are busier than the rest, with how much busier. */
  peaks: [number, number][];
  /** A weekday that has picked up over the last four weeks. */
  rising?: { weekday: number; lift: number };
  ticket: number;
  rating: number;
  reviewsPerWeek: number;
  praise: [string, string[]][];
  complaints: [string, string[]][];
  /** Extra unhappy reviews (2 or 3 stars) each week, with their own words. */
  gripes?: { perWeek: number; lines: string[] };
  webViews: number;
  /** Share of web visitors who click to call, get directions or order. */
  conversion: number;
}

const FOOD_PRAISE: DemoSpec["praise"] = [
  ["staff", ["The staff are so friendly and remember my order.", "Super friendly team, always helpful.", "Kind people behind the counter.", "The team went out of their way to be helpful."]],
  ["quality", ["Everything tastes fresh and delicious.", "The quality is outstanding, worth every visit.", "So fresh you can tell it was made that morning.", "Delicious every single time."]],
  ["wait", ["Quick service even on a busy morning.", "The line moves fast.", "In and out quickly on my way to work."]],
  ["atmosphere", ["Cozy spot with a lovely atmosphere.", "Love the cozy feel of this place."]],
];
const FOOD_COMPLAINTS: DemoSpec["complaints"] = [
  ["wait", ["The wait was far too long on the weekend.", "Slow line and nobody explained the delay."]],
  ["selection", ["They had sold out of what I came for.", "Not much left by the afternoon, sold out."]],
  ["parking", ["Parking nearby is a real hassle."]],
  ["price", ["Prices feel expensive for the portion."]],
];

function food(key: string, name: string, over: Partial<DemoSpec> = {}): DemoSpec {
  return {
    key,
    name,
    group: "food",
    open: 8,
    close: 18,
    closed: [],
    dailyVisits: 70,
    weekdays: [0.9, 0.85, 0.9, 1, 1.2, 1.35, 1.1],
    peaks: [[9, 2.4], [12, 2], [13, 1.6]],
    ticket: 12,
    rating: 4.5,
    reviewsPerWeek: 3,
    praise: FOOD_PRAISE,
    complaints: FOOD_COMPLAINTS,
    webViews: 24,
    conversion: 0.14,
    ...over,
  };
}

export const DEMO_SPECS: Record<string, DemoSpec> = Object.fromEntries(
  [
    food("demo-liv-bakery", "Hearth & Crumb Bakery", {
      open: 7,
      close: 18,
      closed: [0],
      dailyVisits: 96,
      weekdays: [0, 0.58, 0.86, 0.95, 1.12, 1.55, 1.2],
      peaks: [[8, 2.2], [9, 2.8], [10, 2], [12, 1.5]],
      rising: { weekday: 4, lift: 1.2 },
      ticket: 11.5,
      rating: 4.7,
      reviewsPerWeek: 4,
      // So the demo shows what a busy bakery really hears about, with enough reviews behind it.
      gripes: {
        perWeek: 0.8,
        lines: [
          "The wait was far too long on the weekend.",
          "Slow line and nobody explained the delay.",
          "I waited ages in line just for a coffee.",
          "Good bread, but the line barely moved.",
          "Parking nearby is a real hassle.",
          "They had sold out of what I came for.",
          "Prices feel expensive for the portion.",
        ],
      },
      webViews: 34,
    }),
    food("demo-mil-cafe", "Juniper Lane Café", { open: 7, close: 17, dailyVisits: 78, ticket: 13, rating: 4.6, weekdays: [0.75, 0.9, 0.95, 1, 1.15, 1.4, 1.25] }),
    {
      key: "demo-liv-salon",
      name: "Willow & Shear Hair Studio",
      group: "beauty" as const,
      open: 9,
      close: 19,
      closed: [6],
      dailyVisits: 22,
      weekdays: [0.6, 0.8, 0.9, 1.1, 1.35, 1.6, 0],
      peaks: [[11, 1.6], [17, 2.1], [18, 1.7]] as [number, number][],
      ticket: 58,
      rating: 4.8,
      reviewsPerWeek: 1.6,
      praise: [
        ["staff", ["Friendly and patient, they really listen."]],
        ["quality", ["Best cut I have had in years, great quality."]],
        ["clean", ["Spotless and clean studio."]],
      ] as DemoSpec["praise"],
      complaints: [
        ["wait", ["My appointment started late and I had a long wait."]],
        ["price", ["Lovely work but expensive."]],
      ] as DemoSpec["complaints"],
      webViews: 18,
      conversion: 0.2,
    },
    {
      key: "demo-liv-apothecary",
      name: "Northfield Family Apothecary",
      group: "health" as const,
      open: 9,
      close: 21,
      closed: [],
      dailyVisits: 54,
      weekdays: [1.25, 1.05, 1, 1, 1.15, 0.85, 0.6],
      peaks: [[12, 1.7], [17, 2.2], [18, 1.9]] as [number, number][],
      ticket: 24,
      rating: 4.8,
      reviewsPerWeek: 1.2,
      praise: [
        ["staff", ["The pharmacist is kind and helpful."]],
        ["wait", ["Refills are quick, no waiting around."]],
      ] as DemoSpec["praise"],
      complaints: [["parking", ["Hard to find parking after work."]]] as DemoSpec["complaints"],
      webViews: 14,
      conversion: 0.17,
    },
    // Peers: invented businesses nobody owns. They exist only so a local average has something to average.
    food("demo-peer-food-1", "Demo peer 1", { dailyVisits: 61, rating: 4.3, webViews: 19 }),
    food("demo-peer-food-2", "Demo peer 2", { dailyVisits: 88, rating: 4.5, webViews: 27 }),
    food("demo-peer-food-3", "Demo peer 3", { dailyVisits: 54, rating: 4.1, webViews: 15 }),
    food("demo-peer-food-4", "Demo peer 4", { dailyVisits: 102, rating: 4.6, webViews: 31 }),
    food("demo-peer-food-5", "Demo peer 5", { dailyVisits: 73, rating: 4.4, webViews: 22 }),
    food("demo-peer-food-6", "Demo peer 6", { dailyVisits: 66, rating: 4.2, webViews: 20 }),
  ].map((spec) => [spec.key, spec]),
);

export const DEMO_PEERS = Object.keys(DEMO_SPECS).filter((key) => key.startsWith("demo-peer-"));

/* ──────────────────────────── seeded randomness ──────────────────────── */

function randomFrom(seed: string) {
  let a = createHash("sha256").update(seed).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Random = () => number;
const pick = <T>(random: Random, list: T[]) => list[Math.floor(random() * list.length)];
const about = (random: Random, n: number) => Math.max(0, Math.round(n * (0.85 + random() * 0.3)));
/** A whole number whose long-run average is `n`, for small numbers. */
const roughly = (random: Random, n: number) => Math.floor(n) + (random() < n % 1 ? 1 : 0);

function weightedHour(random: Random, spec: DemoSpec): number {
  const hours = Array.from({ length: spec.close - spec.open }, (_, i) => spec.open + i);
  const weights = hours.map((h) => spec.peaks.find(([peak]) => peak === h)?.[1] ?? 1);
  let r = random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < hours.length; i++) if ((r -= weights[i]) <= 0) return hours[i];
  return hours[hours.length - 1];
}

/* ──────────────────────────────── the rows ───────────────────────────── */

interface Ask {
  businessId: string;
  spec: DemoSpec;
  source: SourceId;
  from: string;
  to: string;
  now: number;
  /** The business's demo promotions, for the promotions source. */
  promotions?: DemoPromo[];
}

function visitsAndSales(ask: Ask, day: string, wanted: "foot_traffic" | "pos", out: MetricRow[]) {
  const { businessId, spec } = ask;
  const weekday = weekdayOf(day);
  if (spec.closed.includes(weekday)) return;
  const random = randomFrom(`${businessId}|visits|${day}`);
  const recent = daysInclusive(day, ask.to) <= 28;
  const lift = recent && spec.rising?.weekday === weekday ? spec.rising.lift : 1;
  const visits = about(random, spec.dailyVisits * spec.weekdays[weekday] * lift);
  const regulars = Math.round(spec.dailyVisits * 2.5);
  for (let i = 0; i < visits; i++) {
    const ts = instantOf(day, weightedHour(random, spec), Math.floor(random() * 60));
    // Regulars come back, some much more often than others; the rest are first-timers.
    const who = random() < 0.62 ? `r${Math.floor(random() ** 1.6 * regulars)}` : `n${day}-${i}`;
    const bought = random() < 0.86;
    const amount = Math.round(spec.ticket * (0.45 + random() * 1.2) * 100) / 100;
    if (ts > ask.now) continue;
    if (wanted === "foot_traffic") out.push({ business_id: businessId, ts, source: "foot_traffic", metric: "visit", value: 1, origin: "demo", who });
    else if (bought) out.push({ business_id: businessId, ts, source: "pos", metric: "sale", value: amount, origin: "demo", who });
  }
}

function reviews(ask: Ask, day: string, out: MetricRow[]) {
  const { businessId, spec } = ask;
  const random = randomFrom(`${businessId}|reviews|${day}`);
  const count = roughly(random, spec.reviewsPerWeek / 7);
  for (let i = 0; i < count; i++) {
    const ts = instantOf(day, 10 + Math.floor(random() * 11), Math.floor(random() * 60));
    // Shares chosen so the long-run average lands on the business's rating.
    const gap = 5 - spec.rating;
    const r = random();
    const stars = r < 0.06 * gap ? 1 + Math.floor(random() * 2) : r < 0.18 * gap ? 3 : r < 0.73 * gap ? 4 : 5;
    const themes = stars >= 4 ? spec.praise : spec.complaints;
    const [, lines] = pick(random, themes);
    const text = random() < 0.8 ? pick(random, lines) : "";
    if (ts <= ask.now) out.push({ business_id: businessId, ts, source: "reviews", metric: "review", value: stars, origin: "demo", ...(text ? { text } : {}) });
  }
  if (!spec.gripes) return;
  // Their own seed, so adding them doesn't change the other reviews.
  const grumble = randomFrom(`${businessId}|gripes|${day}`);
  for (let i = roughly(grumble, spec.gripes.perWeek / 7); i > 0; i--) {
    const ts = instantOf(day, 10 + Math.floor(grumble() * 9), Math.floor(grumble() * 60));
    const stars = grumble() < 0.35 ? 2 : 3;
    const text = pick(grumble, spec.gripes.lines);
    if (ts <= ask.now) out.push({ business_id: businessId, ts, source: "reviews", metric: "review", value: stars, origin: "demo", text });
  }
}

function web(ask: Ask, day: string, out: MetricRow[]) {
  const { businessId, spec } = ask;
  const random = randomFrom(`${businessId}|web|${day}`);
  const weekday = weekdayOf(day);
  const people = about(random, spec.webViews * (0.7 + 0.3 * (spec.weekdays[weekday] || 0.8)));
  const referrers = ["Essex Local directory", "Essex Local directory", "Essex Local directory", "Search", "Search", "Direct", "Social", "Other sites"];
  for (let i = 0; i < people; i++) {
    const ts = instantOf(day, 7 + Math.floor(random() * 16), Math.floor(random() * 60));
    const who = `v${day}-${i}`;
    const referrer = pick(random, referrers);
    const first: "listing" | "website" = referrer === "Essex Local directory" || random() < 0.45 ? "listing" : "website";
    const pages: ("listing" | "website")[] = random() < 0.22 ? [first, first === "listing" ? "website" : "listing"] : [first];
    const clicked = random() < spec.conversion;
    const r = random();
    if (ts > ask.now) continue;
    for (const page of pages) out.push({ business_id: businessId, ts, source: "web", metric: "page_view", value: 1, origin: "demo", who, page, referrer });
    if (clicked) {
      const action = r < 0.55 ? "directions" : r < 0.85 ? "call" : "order";
      out.push({ business_id: businessId, ts, source: "web", metric: "action_click", value: 1, origin: "demo", who, action, page: first });
    }
  }
}

function promotions(ask: Ask, day: string, out: MetricRow[]) {
  const { businessId } = ask;
  for (const promo of ask.promotions ?? []) {
    if (day < promo.startDay || day > promo.endDay) continue;
    const random = randomFrom(`${businessId}|promo|${promo.id}|${day}`);
    const views = about(random, promo.viewsPerDay);
    for (let i = 0; i < views; i++) {
      const ts = instantOf(day, 8 + Math.floor(random() * 13), Math.floor(random() * 60));
      const redeemed = random() < promo.rate;
      const amount = Math.round(promo.revenue * (0.7 + random() * 0.6) * 100) / 100;
      if (ts > ask.now) continue;
      out.push({ business_id: businessId, ts, source: "promotions", metric: "promo_view", value: 1, origin: "demo", promoId: promo.id });
      if (redeemed) out.push({ business_id: businessId, ts, source: "promotions", metric: "promo_redemption", value: 1, origin: "demo", promoId: promo.id, amount });
    }
  }
}

export function demoRows(ask: Ask): MetricRow[] {
  const out: MetricRow[] = [];
  const from = ask.from < addDays(ask.to, -400) ? addDays(ask.to, -400) : ask.from;
  for (const day of dayList(from, ask.to)) {
    if (ask.source === "foot_traffic" || ask.source === "pos") visitsAndSales(ask, day, ask.source, out);
    else if (ask.source === "reviews") reviews(ask, day, out);
    else if (ask.source === "web") web(ask, day, out);
    else promotions(ask, day, out);
  }
  return out;
}
