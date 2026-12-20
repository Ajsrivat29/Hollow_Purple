/**
 * Owner Analytics: the arithmetic. Every number on the dashboard comes from
 * these functions, so they are checked against rows counted by hand.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { BENCHMARK_MIN, rangeQuerySchema, type DateRange } from "@/lib/analytics/types";
import type { Loaded, Sources } from "@/lib/server/analytics/adapters";
import { localAverages } from "@/lib/server/analytics/benchmark";
import {
  change,
  compareSection,
  customersSection,
  heatmapSection,
  judgePromotion,
  promotionsSection,
  RangeError422,
  resolveRange,
  reviewsSection,
  todaySection,
  webSection,
  weekdayFacts,
  weekNumbers,
} from "@/lib/server/analytics/calc";
import { CsvError, csvCell, importCsv, parseCsv, parseTime } from "@/lib/server/analytics/csv";
import { DEMO_PEERS, DEMO_SPECS, demoRows } from "@/lib/server/analytics/demo";
import { addClickPings, referrerKind } from "@/lib/server/analytics/ingest";
import { pdfDocument } from "@/lib/server/analytics/pdf";
import { cleanReviewText, type MetricRow } from "@/lib/server/analytics/rows";
import { DEMO_OWNERS } from "@/lib/server/analytics/seed";
import { createAnalyticsStore } from "@/lib/server/analytics/store";
import { recurringThemes } from "@/lib/server/analytics/themes";
import { addDays, hourSpan, instantOf, localTime, todayIn, weekdayOf } from "@/lib/server/analytics/time";
import { demoDetails } from "@/lib/server/places/demo";
import { createSiteStore } from "@/lib/server/sites/store";

const ID = "demo-calc-shop";
/** Thursday 3 December 2026, 6 PM in New Jersey. */
const NOW = instantOf("2026-12-03", 18);
const TODAY = "2026-12-03";

const row = (day: string, hour: number, over: Partial<MetricRow> & Pick<MetricRow, "source" | "metric">): MetricRow => ({
  business_id: ID,
  ts: instantOf(day, hour, 15),
  value: 1,
  origin: "upload",
  ...over,
});
const visit = (day: string, hour: number, value = 1, who?: string) => row(day, hour, { source: "foot_traffic", metric: "visit", value, ...(who ? { who } : {}) });
const review = (day: string, stars: number, text?: string) => row(day, 12, { source: "reviews", metric: "review", value: stars, ...(text ? { text } : {}) });
const view = (day: string, hour: number, who: string, over: Partial<MetricRow> = {}) => row(day, hour, { source: "web", metric: "page_view", who, page: "listing", ...over });
const loaded = (rows: MetricRow[], origin: Loaded["origin"] = "upload"): Loaded => ({ origin, rows });
const none: Loaded = { origin: "none", rows: [] };
const sources = (over: Partial<Sources> = {}): Sources => ({ foot_traffic: none, pos: none, reviews: none, web: loaded([], "live"), promotions: loaded([], "live"), ...over });
const days = (key: DateRange["key"]) => resolveRange({ range: key }, NOW);

describe("dates", () => {
  it("reads New Jersey wall-clock time on both sides of daylight saving", () => {
    expect(new Date(instantOf("2026-07-01", 9)).toISOString()).toBe("2026-07-01T13:00:00.000Z");
    expect(new Date(instantOf("2026-11-30", 9)).toISOString()).toBe("2026-11-30T14:00:00.000Z");
    for (const day of ["2026-03-07", "2026-03-09", "2026-10-31", "2026-11-02"]) {
      expect(localTime(instantOf(day, 23, 30))).toMatchObject({ day, hour: 23 });
    }
    expect(weekdayOf(TODAY)).toBe(3); // Monday is 0
    expect(todayIn(Date.parse("2026-12-04T03:00:00Z"))).toBe(TODAY); // still the evening before in NJ
    expect([hourSpan(9, 11), hourSpan(11, 13)]).toEqual(["9–11 AM", "11 AM–1 PM"]);
  });

  it("resolves the presets and refuses dates that make no sense", () => {
    expect(days("today")).toMatchObject({ from: TODAY, to: TODAY, days: 1 });
    expect(days("7d")).toMatchObject({ from: "2026-11-27", days: 7, label: "Last 7 days" });
    expect(days("30d")).toMatchObject({ from: "2026-11-04", days: 30 });
    expect(resolveRange({ range: "custom", from: "2026-11-01", to: "2026-11-14" }, NOW)).toMatchObject({ days: 14, label: "Nov 1 – Nov 14" });
    for (const bad of [
      {},
      { from: "2026-11-01" },
      { from: "2026-11-14", to: "2026-11-01" },
      { from: "2026-11-01", to: "2026-12-04" },
      { from: "2025-01-01", to: "2026-11-01" },
      { from: "2026-02-30", to: "2026-11-01" },
    ]) {
      expect(() => resolveRange({ range: "custom", ...bad }, NOW), JSON.stringify(bad)).toThrow(RangeError422);
    }
  });

  it("refuses any query setting it doesn't know, such as a business id", () => {
    expect(rangeQuerySchema.parse({})).toEqual({ range: "30d" });
    for (const bad of [{ businessId: ID }, { business_id: ID }, { range: "7d", id: ID }, { range: "forever" }, { from: "yesterday" }]) {
      expect(rangeQuerySchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe("changes", () => {
  it("is worded plainly and never turns a gap into a fall", () => {
    expect(change(118, 100)).toMatchObject({ direction: "up", text: "up 18%" });
    expect(change(95, 100)).toMatchObject({ direction: "down", text: "down 5%" });
    expect(change(101, 100)).toMatchObject({ direction: "flat", text: "about the same" });
    expect(change(0, 0)).toMatchObject({ direction: "flat", text: "no change" });
    expect(change(4, 0)).toMatchObject({ direction: "none", text: "nothing to compare with" });
    expect(change(4, null)).toMatchObject({ direction: "none", text: "no earlier data" });
  });
});

describe("today at a glance", () => {
  it("compares with the same weekday last week, up to the same time of day", () => {
    const foot = loaded([visit(TODAY, 9, 12), visit("2026-11-26", 10, 10), visit("2026-11-26", 20, 50)]);
    const pos = loaded([row(TODAY, 10, { source: "pos", metric: "sale", value: 10.5 }), row(TODAY, 11, { source: "pos", metric: "sale", value: 4.25 })]);
    const today = todaySection(sources({ foot_traffic: foot, pos, reviews: loaded([review("2026-11-01", 5), review("2026-11-02", 4)]) }), NOW);
    expect(today.weekday).toBe("Thursday");
    expect(today.visits).toMatchObject({ value: 12, previous: 10, change: { text: "up 20%" } });
    expect(today.revenue).toMatchObject({ value: 14.75, previous: null });
    expect(today.rating).toEqual({ value: 4.5, count: 2, origin: "upload" });
  });

  it("says nothing where nothing is connected", () => {
    const today = todaySection(sources(), NOW);
    expect([today.visits, today.revenue, today.rating]).toEqual([null, null, null]);
  });
});

/** Four weeks to yesterday: closed Mondays, a rush on Saturday mornings, dead Tuesday afternoons. */
function fourWeeks(): MetricRow[] {
  const rows: MetricRow[] = [];
  for (let back = 1; back <= 28; back++) {
    const day = addDays(TODAY, -back);
    const weekday = weekdayOf(day);
    if (weekday === 0) continue;
    for (let hour = 9; hour < 17; hour++) {
      const value = weekday === 5 && (hour === 9 || hour === 10) ? 20 : weekday === 1 ? (hour >= 14 && hour < 16 ? 1 : 2) : 5;
      rows.push(visit(day, hour, value));
    }
  }
  return rows;
}

describe("busy and quiet times", () => {
  it("averages by weekday and hour and finds the busiest and quietest two hours", () => {
    const heat = heatmapSection(loaded(fourWeeks()), days("30d"), NOW)!;
    expect(heat.hours).toEqual([9, 10, 11, 12, 13, 14, 15, 16]);
    expect(heat.rows[0]).toMatchObject({ weekday: "Monday", closed: true });
    expect(heat.rows[5].values[0]).toBe(20);
    expect(heat.busiest).toMatchObject({ weekday: 5, startHour: 9, endHour: 11, average: 40, label: "Saturdays 9–11 AM" });
    expect(heat.quietest).toMatchObject({ weekday: 1, startHour: 14, average: 2, label: "Tuesdays 2–4 PM" });
    expect(heat.max).toBe(20);
  });

  it("widens a short range to four weeks and says so", () => {
    const heat = heatmapSection(loaded(fourWeeks()), days("today"), NOW)!;
    expect([heat.from, heat.to]).toEqual([addDays(TODAY, -28), addDays(TODAY, -1)]);
    expect(heat.note).toMatch(/4 weeks/);
  });

  it("doesn't call out windows from a handful of visits", () => {
    const heat = heatmapSection(loaded([visit("2026-12-01", 9), visit("2026-12-01", 10)]), days("30d"), NOW)!;
    expect([heat.busiest, heat.quietest]).toEqual([null, null]);
    expect(heatmapSection(none, days("30d"), NOW)).toBeNull();
  });

  it("names the slowest day and a day that has grown", () => {
    const before: MetricRow[] = fourWeeks().map((r) => ({ ...r, ts: r.ts - 28 * 86_400_000, value: localTime(r.ts).weekday === 4 ? 4 : r.value }));
    const facts = weekdayFacts(loaded([...before, ...fourWeeks()]), NOW);
    expect(facts.slowest?.weekday).toBe("Tuesday");
    expect(facts.best).toBe("Saturday");
    expect(facts.rising).toMatchObject({ weekday: "Friday", change: { text: "up 25%" } });
  });
});

describe("reviews", () => {
  const rows = [
    review("2026-12-01", 5, "Friendly staff and fresh bread"),
    review("2026-11-20", 4, "Staff were so helpful"),
    review("2026-11-18", 2, "Long wait in the line"),
    review("2026-11-10", 3, "Waited a while, pricey"),
    review("2026-08-01", 1, "Dirty tables"),
  ];

  it("averages, counts what is new and groups how people felt", () => {
    const section = reviewsSection(loaded(rows), days("30d"), NOW)!;
    expect(section).toMatchObject({ average: 3, count: 5, newInRange: 4, newAverage: 3.5 });
    expect(section.sentiment).toMatchObject({ positive: 2, neutral: 1, negative: 1, basis: "Last 30 days" });
    expect(section.praise[0]).toEqual({ theme: "friendly staff", count: 2 });
    expect(section.complaints[0]).toEqual({ theme: "long waits", count: 2 });
    expect(section.recent.map((r) => r.rating)).toEqual([5, 4, 2, 3]);
    expect(section.trend).toHaveLength(12);
    expect(section.trend.at(-1)).toMatchObject({ average: 5, count: 1 });
  });

  it("counts a theme once per review, from the right side of the rating", () => {
    expect(recurringThemes([{ value: 5, text: "wait wait wait, but quick" }, { value: 2, text: "slow" }], "praise")).toEqual([{ theme: "quick service", count: 1 }]);
  });

  it("strips control and direction-changing characters from review text", () => {
    expect(cleanReviewText("ok‮evil\u0000\n\ttext​")).toBe("ok evil text");
    expect(cleanReviewText("x".repeat(900))).toHaveLength(600);
  });
});

describe("listing and website", () => {
  const rows = [
    view("2026-12-01", 9, "a", { referrer: "Search" }),
    view("2026-12-01", 10, "a", { referrer: "Direct", page: "website" }),
    view("2026-12-02", 9, "a", { referrer: "Social" }),
    view("2026-12-02", 11, "b"),
    row("2026-12-02", 12, { source: "web", metric: "action_click", action: "call", who: "b" }),
    row("2026-12-02", 13, { source: "web", metric: "action_click", action: "order", who: "b" }),
    view("2026-11-26", 9, "z"),
  ];

  it("counts each person once a day, and conversion as people who clicked", () => {
    const web = webSection(loaded(rows, "live"), days("7d"), NOW)!;
    expect(web).toMatchObject({ views: 4, visitors: 3, clicks: { call: 1, directions: 0, order: 1, total: 2 } });
    expect(web.conversion).toBeCloseTo(1 / 3);
    expect(web.pages).toEqual([{ label: "Your directory listing", views: 3 }, { label: "Your website", views: 1 }]);
    expect(Object.fromEntries(web.sources.map((s) => [s.label, s.count]))).toEqual({ Search: 1, Social: 1, Direct: 1 });
    expect(web.series).toHaveLength(7);
    expect(web.viewsChange.text).toBe("up 300%");
  });

  it("sorts referrers into kinds without keeping the address", () => {
    expect(referrerKind(null, "x.test")).toBe("Direct");
    expect(referrerKind("https://x.test/?q=bread", "x.test")).toBe("Essex Local directory");
    expect(referrerKind("https://www.google.com/search?q=secret", "x.test")).toBe("Search");
    expect(referrerKind("https://l.instagram.com/x", "x.test")).toBe("Social");
    expect(referrerKind("https://blog.example/post", "x.test")).toBe("Other sites");
    expect(referrerKind("not a url", "x.test")).toBe("Direct");
  });

  it("adds click reporting to a published page's call, directions and order links only", () => {
    const html =
      '<a class="b" href="tel:+19735550100">Call</a><a href="https://www.google.com/maps/dir/?api=1">Go</a>' +
      '<a href="https://order.example/menu">Order</a><a href="https://www.facebook.com/shop">fb</a><a href="#top">Top</a><a href="/">Home</a>';
    const out = addClickPings(html, "shop-ab12");
    expect(out).toContain('<a ping="/b/shop-ab12/hit?a=call" class="b" href="tel:+19735550100">');
    expect(out).toContain('<a ping="/b/shop-ab12/hit?a=directions" href="https://www.google.com/maps/');
    expect(out).toContain('<a ping="/b/shop-ab12/hit?a=order" href="https://order.example/menu">');
    expect(out.match(/ping=/g)).toHaveLength(3);
    expect(addClickPings(out, "shop-ab12")).toBe(out);
  });
});

describe("promotions", () => {
  it("judges a deal only once enough people have seen it and uses are tracked", () => {
    expect(judgePromotion(500, 50, false).verdict).toBe("unknown");
    expect(judgePromotion(49, 20, true).verdict).toBe("too_early");
    expect(judgePromotion(100, 4, true)).toMatchObject({ verdict: "worked", reason: "Used 4% of the times it was seen." });
    expect(judgePromotion(100, 3, true).verdict).toBe("didnt_work");
  });

  it("uses logged sales, and estimates the rest from the average sale", () => {
    const promo = { id: "a".repeat(16), title: "Deal", description: "d", endsOn: "2026-12-20", expiresAt: "2026-12-21T04:59:59.000Z" };
    const seen = Array.from({ length: 60 }, () => row("2026-12-01", 9, { source: "promotions", metric: "promo_view", promoId: promo.id }));
    const used = [
      row("2026-12-01", 10, { source: "promotions", metric: "promo_redemption", value: 3, amount: 30, promoId: promo.id }),
      row("2026-12-02", 10, { source: "promotions", metric: "promo_redemption", value: 2, promoId: promo.id }),
    ];
    const pos = loaded([row("2026-12-01", 9, { source: "pos", metric: "sale", value: 8 }), row("2026-12-01", 10, { source: "pos", metric: "sale", value: 12 })]);
    const [result] = promotionsSection(loaded([...seen, ...used], "live"), pos, [promo], NOW).rows;
    expect(result).toMatchObject({ views: 60, redemptions: 5, revenue: 50, revenueEstimated: true, verdict: "worked", running: true });
    const [priced] = promotionsSection(loaded([...seen, ...used], "live"), none, [promo], NOW).rows;
    expect(priced).toMatchObject({ revenue: 30, revenueEstimated: false });
    const [untracked] = promotionsSection(loaded(seen, "live"), none, [promo], NOW).rows;
    expect(untracked).toMatchObject({ redemptions: 0, revenue: null, verdict: "unknown" });
  });
});

describe("customers", () => {
  it("splits new from returning and measures who comes back", () => {
    const foot = loaded([visit("2026-09-01", 9, 1, "old"), visit("2026-12-01", 9, 1, "old"), visit("2026-12-01", 10, 1, "twice"), visit("2026-12-02", 10, 1, "twice"), visit("2026-12-02", 11, 1, "once"), visit("2026-12-02", 12, 4)]);
    const customers = customersSection(foot, none, days("7d"), NOW)!;
    expect(customers).toMatchObject({ total: 3, newCount: 2, returningCount: 1 });
    expect(customers.repeatRate).toBeCloseTo(2 / 3);
    expect(customers.topDays[0].weekday).toBe("Tuesday");
    expect(customersSection(loaded([visit("2026-12-01", 9)]), none, days("7d"), NOW)).toBeNull();
  });
});

describe("this week against last week", () => {
  it("adds up seven days each side, and leaves last week blank when there was no history", () => {
    const foot = loaded([visit("2026-12-02", 9, 30), visit("2026-11-24", 9, 20)]);
    const web = loaded([view("2026-12-02", 9, "a")], "live");
    const all = sources({ foot_traffic: foot, web });
    expect(weekNumbers(all, NOW)).toMatchObject({ visits: 30, websiteVisitors: 1, revenue: null, newReviews: null });
    expect(weekNumbers(all, NOW, 7)).toMatchObject({ visits: 20, websiteVisitors: null });
    const compare = compareSection(all, NOW, { averages: { visits: 25 }, note: "n" });
    expect(compare.rows[0]).toMatchObject({ id: "visits", thisWeek: 30, lastWeek: 20, local: 25, change: { text: "up 50%" } });
    expect(compare.benchmark.available).toBe(true);
  });
});

describe("uploads and downloads", () => {
  const opts = { businessId: ID, secret: "s".repeat(40), now: NOW };

  it("reads quoted CSV and several ways of writing a time", () => {
    expect(parseCsv('﻿a,b\r\n"x, ""y""",2\n\n')).toEqual([["a", "b"], ['x, "y"', "2"]]);
    expect(parseTime("2026-11-30 14:05")).toBe(instantOf("2026-11-30", 14, 5));
    expect(parseTime("11/30/2026 2:05 PM")).toBe(instantOf("2026-11-30", 14, 5));
    expect(parseTime("2026-11-30T19:05:00Z")).toBe(instantOf("2026-11-30", 14, 5));
    for (const bad of ["", "yesterday", "2026-13-01", "11/30/2026 14:05 PM", "2026-11-30 25:00"]) expect(parseTime(bad), bad).toBeNull();
  });

  it("imports visits, sales and reviews, scrambling customer ids", () => {
    const visits = importCsv("foot_traffic", "timestamp,visits,customer_id\n2026-11-30 09:15,3,\n2026-11-30 12:40,1,pat@example.com", opts);
    expect(visits.rows).toHaveLength(2);
    expect(visits.rows.every((r) => r.business_id === ID && r.origin === "upload")).toBe(true);
    expect(JSON.stringify(visits.rows)).not.toContain("pat@example.com");
    expect(visits.rows[1].who).toMatch(/^[a-f0-9]{16}$/);
    // The same customer at another business gets another fingerprint.
    const other = importCsv("foot_traffic", "timestamp,customer_id\n2026-11-30 12:40,pat@example.com", { ...opts, businessId: "demo-other" });
    expect(other.rows[0].who).not.toBe(visits.rows[1].who);
    expect(importCsv("pos", 'date,amount\n2026-11-30,"$1,204.50"', opts).rows[0]).toMatchObject({ metric: "sale", value: 1204.5 });
    expect(importCsv("reviews", 'date,rating,text\n2026-11-28,5,"Great, truly"', opts).rows[0]).toMatchObject({ value: 5, text: "Great, truly" });
  });

  it("saves nothing from a file with a bad line, and says which", () => {
    expect(() => importCsv("reviews", "date,rating\n2026-11-28,5\n2026-11-29,9", opts)).toThrow(/Line 3.*1 to 5/);
    expect(() => importCsv("pos", "date\n2026-11-28", opts)).toThrow(/amount/);
    expect(() => importCsv("foot_traffic", "", opts)).toThrow(CsvError);
    expect(() => importCsv("foot_traffic", "date\n2020-01-01", opts)).toThrow(/last 180 days/);
    expect(importCsv("foot_traffic", "date\n2020-01-01\n2026-11-30\n2027-01-01", opts)).toMatchObject({ skipped: 2 });
  });

  it("stops a spreadsheet from running text as a formula", () => {
    expect(csvCell('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
    for (const start of ["+1", "-1", "@x"]) expect(csvCell(start)).toBe(`'${start}`);
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell(null)).toBe("");
  });

  it("writes a well-formed PDF whose cross-reference table points at its objects", () => {
    const pdf = pdfDocument([{ text: "Café (open) \\ 5% — “quoted” 🚀", size: 20 }, ...Array.from({ length: 120 }, (_, i) => ({ text: `line ${i} `.repeat(12) }))]);
    const text = pdf.toString("latin1");
    expect(text.startsWith("%PDF-1.")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    const start = Number(/startxref\s+(\d+)/.exec(text)![1]);
    expect(text.slice(start, start + 4)).toBe("xref");
    const offsets = [...text.slice(start).matchAll(/^(\d{10}) 00000 n/gm)].map((m) => Number(m[1]));
    offsets.forEach((offset, i) => expect(text.slice(offset, offset + 12)).toMatch(new RegExp(`^${i + 1} 0 obj`)));
    expect(text.match(/\/Type \/Page\b/g)!.length).toBeGreaterThan(1);
  });
});

describe("demo data", () => {
  const ask = (source: "foot_traffic" | "reviews" | "web") => ({ businessId: "demo-liv-bakery", spec: DEMO_SPECS["demo-liv-bakery"], source, from: "2026-11-01", to: TODAY, now: NOW });

  it("is the same every time, belongs to one business and never comes from the future", () => {
    for (const source of ["foot_traffic", "reviews", "web"] as const) {
      const rows = demoRows(ask(source));
      expect(rows).toEqual(demoRows(ask(source)));
      expect(rows.length).toBeGreaterThan(5);
      expect(rows.every((r) => r.business_id === "demo-liv-bakery" && r.origin === "demo" && r.source === source && r.ts <= NOW)).toBe(true);
    }
  });

  it("uses only invented businesses, matching the demo directory", () => {
    for (const id of DEMO_OWNERS.flatMap((o) => o.businesses)) {
      expect(demoDetails(id)?.name, id).toBe(DEMO_SPECS[id].name);
    }
    expect(DEMO_PEERS.length).toBeGreaterThanOrEqual(BENCHMARK_MIN);
    expect(DEMO_PEERS.every((id) => demoDetails(id) === null)).toBe(true);
  });
});

describe("local averages", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "essex-bench-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function world(peers: number, options: { demo?: boolean; approved?: boolean; held?: boolean } = {}) {
    const demo = options.demo ?? true;
    const store = createSiteStore(dir);
    const analytics = createAnalyticsStore(path.join(dir, "analytics"));
    for (let i = 1; i <= peers; i++) {
      const id = demo ? `demo-peer-food-${i}` : `osm-node-${i}`;
      if (demo) {
        await analytics.tenant(id).saveProfile({ name: `Peer Secret ${i}`, group: "food", owner: null, demo: { key: id, promotions: [] } });
        continue;
      }
      const hash = String(i).repeat(64);
      if (options.held !== false) {
        await store.update(id, (r) => ({
          ...r,
          siteStatus: "claimed",
          claimedBy: { channel: "email", masked: "x", contactHash: hash, matchesRecord: false },
          claimVerifiedAt: new Date(NOW).toISOString(),
          approvedAt: options.approved === false ? null : new Date(NOW).toISOString(),
        }));
      }
      await analytics.claim(id, hash);
      const tenant = analytics.tenant(id);
      await tenant.saveProfile({ name: `Peer Secret ${i}`, group: "food", owner: hash, demo: null });
      await tenant.saveUpload("foot_traffic", [{ ...visit("2026-12-01", 9, 10 * i + 1), business_id: id }], new Date(NOW).toISOString());
    }
    const ask = (over: Partial<Parameters<typeof localAverages>[1]> = {}) =>
      localAverages({ analytics, records: () => store.list(), claimReview: true }, { businessIds: ["demo-liv-bakery"], group: "food", demo, now: NOW, ...over });
    return { ask };
  }

  it(`shows nothing with fewer than ${BENCHMARK_MIN} others`, async () => {
    const { ask } = await world(BENCHMARK_MIN - 1);
    const result = await ask();
    expect(result.averages).toEqual({});
    expect(result.note).toMatch(/at least 5/);
  });

  it("gives only rounded averages, with no names, ids or counts", async () => {
    const { ask } = await world(6);
    const result = await ask();
    expect(result.averages.visits! % 5).toBe(0);
    expect(Object.keys(result.averages).sort()).toEqual(["newReviews", "rating", "visits", "websiteVisitors"]);
    expect(JSON.stringify(result)).not.toMatch(/Peer|demo-peer|owner/);
  });

  it("never counts the asker's own businesses, other kinds, or demos for a real business", async () => {
    const { ask } = await world(5);
    expect((await ask({ businessIds: ["demo-peer-food-1"] })).averages).toEqual({});
    expect((await ask({ group: "beauty" })).averages).toEqual({});
    expect((await ask({ demo: false })).averages).toEqual({});
  });

  it("counts a real business only while it is held and approved", async () => {
    const real = await world(5, { demo: false });
    expect((await real.ask()).averages.visits).toBe(30); // 11, 21, 31, 41, 51 → 31 → nearest 5
    await rm(dir, { recursive: true, force: true });
    expect((await (await world(5, { demo: false, approved: false })).ask()).averages).toEqual({});
    await rm(dir, { recursive: true, force: true });
    expect((await (await world(5, { demo: false, held: false })).ask()).averages).toEqual({});
  });
});
