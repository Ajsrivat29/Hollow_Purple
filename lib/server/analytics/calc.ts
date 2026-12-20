/**
 * Every number on the dashboard, computed from normalized rows with plain code.
 * Nothing here touches disk, the network or a model.
 */
import {
  HISTORY_DAYS,
  type Change,
  type CompareRow,
  type CompareSection,
  type CustomersSection,
  type DateRange,
  type HeatmapSection,
  type Metric,
  type PromotionRow,
  type PromotionsSection,
  type RangeQuery,
  type ReviewsSection,
  type TodaySection,
  type TrafficWindow,
  type Verdict,
  type WebSection,
} from "../../analytics/types.ts";
import type { Promotion } from "../../sites/schemas.ts";
import type { Loaded, Sources } from "./adapters.ts";
import type { MetricRow } from "./rows.ts";
import { recurringThemes } from "./themes.ts";
import { addDays, dayList, daysInclusive, hourName, hourSpan, instantOf, isRealDay, localTime, shortDay, todayIn, WEEKDAYS, weekdayOf } from "./time.ts";

const DAY_MS = 86_400_000;
/** Busy and quiet times are only called out with at least this much behind them. */
const MIN_VISITS_FOR_WINDOWS = 30;
/** A promotion is judged once this many people have seen it. */
export const PROMO_MIN_VIEWS = 50;
/** "Worked": at least this share of the people who saw it used it. */
export const PROMO_WORKED_RATE = 0.04;

export class RangeError422 extends Error {
  field: string;
  constructor(field: string, message: string) {
    super(message);
    this.field = field;
  }
}

export function resolveRange(query: RangeQuery, now: number): DateRange {
  const today = todayIn(now);
  const oldest = addDays(today, -(HISTORY_DAYS - 1));
  let from = today;
  let to = today;
  if (query.range === "7d") from = addDays(today, -6);
  else if (query.range === "30d") from = addDays(today, -29);
  else if (query.range === "custom") {
    if (!query.from || !isRealDay(query.from)) throw new RangeError422("from", "Pick a start date.");
    if (!query.to || !isRealDay(query.to)) throw new RangeError422("to", "Pick an end date.");
    ({ from, to } = query as { from: string; to: string });
    if (from > to) throw new RangeError422("from", "The start date is after the end date.");
    if (to > today) throw new RangeError422("to", "The end date can’t be in the future.");
    if (from < oldest) throw new RangeError422("from", `Pick a start date within the last ${HISTORY_DAYS} days.`);
  }
  const days = daysInclusive(from, to);
  const label =
    query.range === "today" ? "Today"
    : query.range === "7d" ? "Last 7 days"
    : query.range === "30d" ? "Last 30 days"
    : from === to ? shortDay(from)
    : `${shortDay(from)} – ${shortDay(to)}`;
  return { key: query.range, from, to, days, label };
}

/* ──────────────────────────────── helpers ────────────────────────────── */

export function change(current: number | null, previous: number | null): Change {
  if (current === null || previous === null) return { ratio: null, direction: "none", text: "no earlier data" };
  if (previous === 0) {
    return current === 0
      ? { ratio: 0, direction: "flat", text: "no change" }
      : { ratio: null, direction: "none", text: "nothing to compare with" };
  }
  const ratio = (current - previous) / previous;
  if (Math.abs(ratio) < 0.02) return { ratio, direction: "flat", text: "about the same" };
  const percent = Math.round(Math.abs(ratio) * 100);
  return ratio > 0 ? { ratio, direction: "up", text: `up ${percent}%` } : { ratio, direction: "down", text: `down ${percent}%` };
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const sum = (rows: MetricRow[]) => rows.reduce((total, r) => total + r.value, 0);
const average = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
const between = (rows: MetricRow[], start: number, end: number) => rows.filter((r) => r.ts >= start && r.ts <= end);
const of = (rows: MetricRow[], metric: MetricRow["metric"]) => rows.filter((r) => r.metric === metric);
const dayOf = (row: MetricRow) => localTime(row.ts).day;

/** The instants a range covers, ending now if it includes today. */
function span(range: Pick<DateRange, "from" | "to">, now: number) {
  return { start: instantOf(range.from, 0), end: Math.min(now, instantOf(addDays(range.to, 1), 0) - 1) };
}

/** The same stretch of time, `days` earlier. For "today" that's the same weekday last week. */
function earlier(range: DateRange, now: number) {
  const days = range.key === "today" ? 7 : range.days;
  const { start, end } = span(range, now);
  return { start: start - days * DAY_MS, end: end - days * DAY_MS };
}

/** Null when there's no data going back that far, so a gap never reads as a fall to zero. */
function earlierValue(rows: MetricRow[], window: { start: number; end: number }, measure: (rows: MetricRow[]) => number): number | null {
  return rows.some((r) => r.ts <= window.end) ? measure(between(rows, window.start, window.end)) : null;
}

const visitorKey = (r: MetricRow) => `${dayOf(r)}|${r.who ?? r.ts}`;
const uniqueVisitors = (rows: MetricRow[]) => new Set(of(rows, "page_view").map(visitorKey)).size;

/* ───────────────────────────── 1. today ──────────────────────────────── */

export function todaySection(sources: Sources, now: number): TodaySection {
  const day = todayIn(now);
  const range: DateRange = { key: "today", from: day, to: day, days: 1, label: "Today" };
  const today = span(range, now);
  const lastWeek = earlier(range, now);
  const metric = (loaded: Loaded, rows: MetricRow[], measure: (rows: MetricRow[]) => number): Metric | null => {
    if (loaded.origin === "none") return null;
    const value = measure(between(rows, today.start, today.end));
    const previous = earlierValue(rows, lastWeek, measure);
    return { value, previous, change: change(value, previous), origin: loaded.origin };
  };
  const reviews = of(sources.reviews.rows, "review").filter((r) => r.ts <= now);
  return {
    day,
    weekday: WEEKDAYS[weekdayOf(day)],
    visits: metric(sources.foot_traffic, of(sources.foot_traffic.rows, "visit"), sum),
    websiteViews: metric(sources.web, of(sources.web.rows, "page_view"), sum) ?? { value: 0, previous: null, change: change(0, null), origin: "live" },
    revenue: metric(sources.pos, of(sources.pos.rows, "sale"), (rows) => Math.round(sum(rows) * 100) / 100),
    rating: reviews.length ? { value: round1(average(reviews.map((r) => r.value))!), count: reviews.length, origin: sources.reviews.origin } : null,
  };
}

/* ──────────────────────────── 2. busy times ──────────────────────────── */

/** Whole days to read patterns from: the range, widened to at least four weeks, without today's partial day. */
function patternDays(rows: MetricRow[], range: DateRange, now: number) {
  const today = todayIn(now);
  const to = range.to === today ? addDays(today, -1) : range.to;
  let from = range.from;
  let note: string | null = null;
  if (from > to || daysInclusive(from, to) < 28) {
    from = addDays(to, -27);
    note = `Busy and quiet times need a few weeks of data, so this shows the 4 weeks to ${shortDay(to)}.`;
  }
  const first = rows.reduce<string | null>((min, r) => (min === null || dayOf(r) < min ? dayOf(r) : min), null);
  if (first && first > from && first <= to) {
    from = first;
    note = `Based on ${daysInclusive(from, to)} days, from ${shortDay(from)} when your data starts.`;
  }
  return { from, to, note };
}

function weekdayAverages(rows: MetricRow[], from: string, to: string): (number | null)[] {
  const days = new Array<number>(7).fill(0);
  for (const day of dayList(from, to)) days[weekdayOf(day)]++;
  const totals = new Array<number>(7).fill(0);
  for (const r of rows) {
    const at = localTime(r.ts);
    if (at.day >= from && at.day <= to) totals[at.weekday] += r.value;
  }
  return totals.map((total, i) => (days[i] ? total / days[i] : null));
}

export function heatmapSection(foot: Loaded, range: DateRange, now: number): HeatmapSection | null {
  if (foot.origin === "none") return null;
  const visits = of(foot.rows, "visit");
  const { from, to, note } = patternDays(visits, range, now);
  const occurrences = new Array<number>(7).fill(0);
  for (const day of dayList(from, to)) occurrences[weekdayOf(day)]++;

  const totals = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  let all = 0;
  for (const r of visits) {
    const at = localTime(r.ts);
    if (at.day < from || at.day > to) continue;
    totals[at.weekday][at.hour] += r.value;
    all += r.value;
  }
  const perHour = Array.from({ length: 24 }, (_, h) => totals.reduce((a, row) => a + row[h], 0));
  // Hours the business is typically open; a stray late entry doesn't stretch the chart.
  const floor = Math.max(...perHour) * 0.02;
  const open = perHour.map((n) => n > floor);
  const first = open.indexOf(true);
  const last = open.lastIndexOf(true);
  const hours = first < 0 ? [] : Array.from({ length: last - first + 1 }, (_, i) => first + i);

  const rows = totals.map((row, weekday) => ({
    weekday: WEEKDAYS[weekday],
    closed: row.every((n) => n === 0),
    values: hours.map((h) => (occurrences[weekday] ? round1(row[h] / occurrences[weekday]) : 0)),
  }));

  let busiest: TrafficWindow | null = null;
  let quietest: TrafficWindow | null = null;
  if (all >= MIN_VISITS_FOR_WINDOWS && hours.length >= 2) {
    rows.forEach((row, weekday) => {
      if (row.closed) return;
      const active = row.values.map((v, i) => (v > 0 ? i : -1)).filter((i) => i >= 0);
      for (let i = 0; i + 1 < hours.length; i++) {
        const average = round1(row.values[i] + row.values[i + 1]);
        const found: TrafficWindow = {
          weekday,
          startHour: hours[i],
          endHour: hours[i] + 2,
          average,
          label: `${WEEKDAYS[weekday]}s ${hourSpan(hours[i], hours[i] + 2)}`,
        };
        if (!busiest || average > busiest.average) busiest = found;
        // A quiet window has to sit inside that day's opening hours.
        if (i >= active[0] && i + 1 <= active[active.length - 1] && (!quietest || average < quietest.average)) quietest = found;
      }
    });
  }
  const max = Math.max(0, ...rows.flatMap((r) => r.values));
  return {
    origin: foot.origin,
    from,
    to,
    note: all === 0 ? "No visits recorded in this period." : note,
    hours,
    rows,
    max,
    busiest,
    quietest,
  };
}

export interface WeekdayFacts {
  slowest: { weekday: string; belowAverage: number } | null;
  best: string | null;
  /** The weekday that grew most over the last four weeks against the four before, if any grew 8% or more. */
  rising: { weekday: string; change: Change } | null;
}

export function weekdayFacts(foot: Loaded, now: number): WeekdayFacts {
  const visits = of(foot.rows, "visit");
  const to = addDays(todayIn(now), -1);
  const from = addDays(to, -27);
  const averages = weekdayAverages(visits, from, to);
  const open = averages.map((v, i) => ({ i, v: v ?? 0 })).filter((d) => d.v > 0);
  if (open.length < 2 || sum(visits) < MIN_VISITS_FOR_WINDOWS) return { slowest: null, best: null, rising: null };
  const mean = average(open.map((d) => d.v))!;
  const slowest = open.reduce((a, b) => (b.v < a.v ? b : a));
  const best = open.reduce((a, b) => (b.v > a.v ? b : a));
  const beforeTo = addDays(from, -1);
  const beforeFrom = addDays(beforeTo, -27);
  let rising: WeekdayFacts["rising"] = null;
  if (visits.some((r) => dayOf(r) <= beforeFrom)) {
    const before = weekdayAverages(visits, beforeFrom, beforeTo);
    const growth = open
      .map((d) => ({ i: d.i, ratio: before[d.i] ? d.v / before[d.i]! - 1 : 0 }))
      .reduce((a, b) => (b.ratio > a.ratio ? b : a));
    if (growth.ratio >= 0.08) rising = { weekday: WEEKDAYS[growth.i], change: change(1 + growth.ratio, 1) };
  }
  const gap = (mean - slowest.v) / mean;
  return {
    slowest: gap >= 0.08 ? { weekday: WEEKDAYS[slowest.i], belowAverage: gap } : null,
    best: WEEKDAYS[best.i],
    rising,
  };
}

/* ───────────────────────────── 3. reviews ────────────────────────────── */

export function reviewsSection(loaded: Loaded, range: DateRange, now: number): ReviewsSection | null {
  if (loaded.origin === "none") return null;
  const { start, end } = span(range, now);
  const all = of(loaded.rows, "review").filter((r) => r.ts <= end);
  const inRange = between(all, start, end);
  const rated = (rows: MetricRow[]) => {
    const mean = average(rows.map((r) => r.value));
    return mean === null ? null : round1(mean);
  };

  const trend = Array.from({ length: 12 }, (_, i) => {
    const last = addDays(range.to, -7 * (11 - i));
    const week = addDays(last, -6);
    const rows = between(all, instantOf(week, 0), instantOf(addDays(last, 1), 0) - 1);
    return { week, label: shortDay(week), average: rated(rows), count: rows.length };
  });

  const useRange = inRange.length >= 3;
  const basisRows = useRange ? inRange : between(all, end - 90 * DAY_MS, end);
  const count = (test: (v: number) => boolean) => basisRows.filter((r) => test(r.value)).length;
  return {
    origin: loaded.origin,
    average: rated(all),
    count: all.length,
    trend,
    newInRange: inRange.length,
    newAverage: rated(inRange),
    sentiment: {
      positive: count((v) => v >= 4),
      neutral: count((v) => v === 3),
      negative: count((v) => v <= 2),
      basis: useRange ? range.label : "Last 90 days",
    },
    praise: recurringThemes(basisRows, "praise"),
    complaints: recurringThemes(basisRows, "complaint"),
    recent: [...inRange].sort((a, b) => b.ts - a.ts).slice(0, 6).map((r) => ({ date: dayOf(r), rating: r.value, text: r.text ?? "" })),
  };
}

/* ───────────────────────── 4. listing and website ────────────────────── */

export function webSection(loaded: Loaded, range: DateRange, now: number): WebSection | null {
  if (loaded.origin === "none") return null;
  const { start, end } = span(range, now);
  const rows = between(loaded.rows, start, end);
  const views = of(rows, "page_view");
  const clicks = of(rows, "action_click");
  const visitors = uniqueVisitors(rows);

  let series: WebSection["series"];
  const bucket = (label: string, part: MetricRow[]) => ({ label, views: of(part, "page_view").length, visitors: uniqueVisitors(part) });
  if (range.days === 1) {
    const hours = Array.from({ length: 24 }, (_, h) => h).filter((h) => instantOf(range.from, h) <= now);
    series = hours.map((h) => bucket(hourName(h), rows.filter((r) => localTime(r.ts).hour === h)));
  } else {
    const days = dayList(range.from, range.to);
    const size = days.length > 35 ? 7 : 1;
    const byDay = new Map<string, MetricRow[]>();
    for (const r of rows) {
      const day = dayOf(r);
      (byDay.get(day) ?? byDay.set(day, []).get(day)!).push(r);
    }
    series = [];
    for (let i = 0; i < days.length; i += size) {
      const group = days.slice(i, i + size);
      series.push(bucket(size === 1 ? shortDay(group[0]) : `Week of ${shortDay(group[0])}`, group.flatMap((d) => byDay.get(d) ?? [])));
    }
  }

  const cameFrom = new Map<string, string>();
  for (const r of [...views].sort((a, b) => a.ts - b.ts)) {
    if (!cameFrom.has(visitorKey(r))) cameFrom.set(visitorKey(r), r.referrer ?? "Direct");
  }
  const bySource = new Map<string, number>();
  for (const source of cameFrom.values()) bySource.set(source, (bySource.get(source) ?? 0) + 1);

  const clicked = (action: "call" | "directions" | "order") => clicks.filter((r) => r.action === action).length;
  const clickers = new Set(clicks.map(visitorKey)).size;
  const before = earlier(range, now);
  return {
    origin: loaded.origin,
    views: views.length,
    visitors,
    viewsChange: change(views.length, earlierValue(of(loaded.rows, "page_view"), before, (r) => r.length)),
    series,
    pages: [
      { label: "Your directory listing", views: views.filter((r) => r.page === "listing").length },
      { label: "Your website", views: views.filter((r) => r.page === "website").length },
    ].sort((a, b) => b.views - a.views),
    sources: [...bySource]
      .map(([label, count]) => ({ label, count, share: count / cameFrom.size }))
      .sort((a, b) => b.count - a.count),
    clicks: { call: clicked("call"), directions: clicked("directions"), order: clicked("order"), total: clicks.length },
    conversion: visitors ? Math.min(1, clickers / visitors) : null,
  };
}

/* ──────────────────────────── 5. promotions ──────────────────────────── */

const percent = (rate: number) => `${rate < 0.095 ? round1(rate * 100) : Math.round(rate * 100)}%`;

export function judgePromotion(views: number, redeemed: number, tracked: boolean): { verdict: Verdict; reason: string } {
  if (!tracked) return { verdict: "unknown", reason: "Log redemptions when people use it and you’ll see whether it’s working." };
  if (views < PROMO_MIN_VIEWS) return { verdict: "too_early", reason: `Seen ${views} ${views === 1 ? "time" : "times"} so far. We judge after ${PROMO_MIN_VIEWS}.` };
  const rate = redeemed / views;
  return rate >= PROMO_WORKED_RATE
    ? { verdict: "worked", reason: `Used ${percent(Math.min(1, rate))} of the times it was seen.` }
    : { verdict: "didnt_work", reason: `Used only ${percent(rate)} of the times it was seen. Try a clearer or bigger offer.` };
}

/** Each deal over its whole run, so the numbers and the verdict always describe the same thing. */
export function promotionsSection(loaded: Loaded, pos: Loaded, promotions: Promotion[], now: number): PromotionsSection {
  const end = now;
  const tracked = loaded.origin === "demo" || loaded.rows.some((r) => r.metric === "promo_redemption");
  const sales = between(of(pos.rows, "sale"), end - 30 * DAY_MS, end);
  const averageSale = average(sales.map((r) => r.value));

  const rows: PromotionRow[] = promotions.map((promo) => {
    const mine = loaded.rows.filter((r) => r.promoId === promo.id && r.ts <= end);
    const redemptions = of(mine, "promo_redemption");
    const count = sum(redemptions);
    const priced = redemptions.filter((r) => r.amount !== undefined);
    const unpriced = sum(redemptions) - sum(priced);
    let revenue: number | null = priced.reduce((a, r) => a + r.amount!, 0);
    let estimated = false;
    if (unpriced > 0 && averageSale !== null) {
      revenue += unpriced * averageSale;
      estimated = true;
    } else if (priced.length === 0) revenue = null;
    const seen = of(mine, "promo_view").length;
    return {
      id: promo.id,
      title: promo.title,
      running: Date.parse(promo.expiresAt) > now,
      endsOn: promo.endsOn,
      views: seen,
      redemptions: count,
      revenue: revenue === null ? (count === 0 && tracked ? 0 : null) : Math.round(revenue),
      revenueEstimated: estimated,
      ...judgePromotion(seen, count, tracked),
    };
  });
  rows.sort((a, b) => Number(b.running) - Number(a.running) || b.endsOn.localeCompare(a.endsOn));
  return { origin: loaded.origin, rows };
}

/* ───────────────────────────── 6. customers ──────────────────────────── */

export function customersSection(foot: Loaded, pos: Loaded, range: DateRange, now: number): CustomersSection | null {
  const choices: [Loaded, MetricRow["metric"]][] = [[foot, "visit"], [pos, "sale"]];
  const found = choices.find(([loaded, metric]) => loaded.rows.some((r) => r.metric === metric && r.who));
  if (!found) return null;
  const [loaded, metric] = found;
  const { start, end } = span(range, now);
  const rows = of(loaded.rows, metric).filter((r) => r.who && r.ts <= end);

  const first = new Map<string, number>();
  const days = new Map<string, Set<string>>();
  for (const r of rows) {
    first.set(r.who!, Math.min(first.get(r.who!) ?? r.ts, r.ts));
    (days.get(r.who!) ?? days.set(r.who!, new Set()).get(r.who!)!).add(dayOf(r));
  }
  const present = new Set(between(rows, start, end).map((r) => r.who!));
  let newCount = 0;
  let repeat = 0;
  for (const who of present) {
    if (first.get(who)! >= start) newCount++;
    if (days.get(who)!.size > 1) repeat++;
  }

  // One visit per customer per day, whichever source it came from.
  const visits: MetricRow[] = [...days].flatMap(([who, set]) => [...set].map((day) => ({ ...rows[0], who, value: 1, ts: instantOf(day, 12) })));
  const window = patternDays(visits, range, now);
  const topDays = weekdayAverages(visits, window.from, window.to)
    .map((v, i) => ({ weekday: WEEKDAYS[i], averageVisits: round1(v ?? 0) }))
    .filter((d) => d.averageVisits > 0)
    .sort((a, b) => b.averageVisits - a.averageVisits)
    .slice(0, 3);
  return {
    origin: loaded.origin,
    total: present.size,
    newCount,
    returningCount: present.size - newCount,
    repeatRate: present.size ? repeat / present.size : null,
    topDays,
    topDaysNote: `Average customers per day, ${shortDay(window.from)} – ${shortDay(window.to)}.`,
  };
}

/* ───────────────────────────── 7. compare ────────────────────────────── */

export interface WeekNumbers {
  visits: number | null;
  revenue: number | null;
  websiteVisitors: number | null;
  clicks: number | null;
  newReviews: number | null;
  /** Average over the 90 days up to the end of the week. */
  rating: number | null;
}

/** The seven days ending `daysAgo` days before now. */
export function weekNumbers(sources: Pick<Sources, "foot_traffic" | "pos" | "web" | "reviews">, now: number, daysAgo = 0): WeekNumbers {
  const end = now - daysAgo * DAY_MS;
  const start = end - 7 * DAY_MS + 1;
  const measure = (loaded: Loaded, metric: MetricRow["metric"], value: (rows: MetricRow[]) => number) => {
    if (loaded.origin === "none") return null;
    const rows = of(loaded.rows, metric);
    // Live counting has no history before its first event, which is not the same as zero.
    if (daysAgo > 0 && !rows.some((r) => r.ts <= end)) return null;
    return value(between(rows, start, end));
  };
  const recent = between(of(sources.reviews.rows, "review"), end - 90 * DAY_MS, end);
  const mean = average(recent.map((r) => r.value));
  return {
    visits: measure(sources.foot_traffic, "visit", sum),
    revenue: measure(sources.pos, "sale", (rows) => Math.round(sum(rows))),
    websiteVisitors: measure(sources.web, "page_view", uniqueVisitors),
    clicks: measure(sources.web, "action_click", (rows) => rows.length),
    newReviews: measure(sources.reviews, "review", (rows) => rows.length),
    rating: mean === null ? null : round1(mean),
  };
}

export type LocalAverages = Partial<Record<"visits" | "websiteVisitors" | "newReviews" | "rating", number>>;

export function compareSection(sources: Sources, now: number, local: { averages: LocalAverages; note: string }): CompareSection {
  const current = weekNumbers(sources, now);
  const previous = weekNumbers(sources, now, 7);
  const row = (id: CompareRow["id"], label: string, unit: CompareRow["unit"]): CompareRow => {
    const thisWeek = current[id];
    const lastWeek = previous[id];
    let delta = change(thisWeek, lastWeek);
    if (unit === "rating" && thisWeek !== null && lastWeek !== null) {
      const diff = round1(thisWeek - lastWeek);
      delta =
        diff === 0 ? { ratio: 0, direction: "flat", text: "no change" }
        : { ratio: diff / lastWeek, direction: diff > 0 ? "up" : "down", text: `${diff > 0 ? "up" : "down"} ${Math.abs(diff).toFixed(1)}` };
    }
    return { id, label, unit, thisWeek, lastWeek, change: delta, local: local.averages[id as keyof LocalAverages] ?? null };
  };
  return {
    rows: [
      row("visits", "Visits", "count"),
      row("revenue", "Revenue", "money"),
      row("websiteVisitors", "Online visitors", "count"),
      row("clicks", "Calls, directions and orders", "count"),
      row("newReviews", "New reviews", "count"),
      row("rating", "Rating (last 90 days)", "rating"),
    ],
    benchmark: { available: Object.keys(local.averages).length > 0, note: local.note },
  };
}
