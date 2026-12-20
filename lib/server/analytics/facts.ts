/**
 * The numbers recommendations are allowed to talk about. Each fact is computed
 * here from the dashboard, already formatted. A model only ever refers to a
 * fact by its id; code puts the value into the sentence.
 */
import type { Dashboard, SourceId, TrafficWindow } from "../../analytics/types.ts";
import type { WeekdayFacts } from "./calc.ts";
import type { MetricRow } from "./rows.ts";
import { localTime } from "./time.ts";

export interface Fact {
  id: string;
  label: string;
  value: string;
}

export interface FactContext {
  businessName: string;
  facts: Fact[];
  quiet: TrafficWindow | null;
  /** A review from the last 30 days worth replying to: the latest unhappy one with words, else the latest with words. */
  reviewToAnswer: { rating: number; text: string; date: string } | null;
  runningPromotions: { title: string }[];
  missing: SourceId[];
  awaitingReview: boolean;
}

export const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const count = (n: number) => Math.round(n).toLocaleString("en-US");
const percent = (rate: number) => `${Math.round(rate * 100)}%`;
const listing = (items: string[]) => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

const SOURCE_WORDS: Record<SourceId, string> = {
  foot_traffic: "foot traffic",
  pos: "sales",
  reviews: "reviews",
  web: "online visits",
  promotions: "promotions",
};

function pickReview(rows: MetricRow[], from: string, to: string): FactContext["reviewToAnswer"] {
  const written = rows
    .filter((r) => r.metric === "review" && r.text)
    .map((r) => ({ rating: r.value, text: r.text!, date: localTime(r.ts).day, ts: r.ts }))
    .filter((r) => r.date >= from && r.date <= to)
    .sort((a, b) => b.ts - a.ts);
  const found = written.find((r) => r.rating <= 3) ?? written[0];
  return found ? { rating: found.rating, text: found.text, date: found.date } : null;
}

/** `board` must be built for the last 30 days. */
export function buildFacts(board: Dashboard, weekdays: WeekdayFacts, extra: { awaitingReview: boolean; reviews: MetricRow[] }): FactContext {
  const facts: Fact[] = [];
  const add = (id: string, label: string, value: string | null | undefined) => {
    if (value) facts.push({ id, label, value });
  };
  const week = new Map(board.compare.rows.map((r) => [r.id, r]));
  const comparable = (id: Parameters<typeof week.get>[0]) => {
    const row = week.get(id)!;
    return row.change.direction === "none" ? null : row.change.text;
  };

  const visits = week.get("visits")!;
  if (visits.thisWeek !== null) {
    add("visits_week", "Visits in the last 7 days", count(visits.thisWeek));
    add("visits_week_change", "Visits compared with the 7 days before", comparable("visits"));
    if (visits.local !== null) add("local_visits_week", "Visits a week at similar businesses (average)", count(visits.local));
  }
  const revenue = week.get("revenue")!;
  if (revenue.thisWeek !== null) {
    add("revenue_week", "Revenue in the last 7 days", money(revenue.thisWeek));
    add("revenue_week_change", "Revenue compared with the 7 days before", comparable("revenue"));
  }
  const heat = board.heatmap;
  add("busy_window", "Busiest two hours", heat?.busiest?.label);
  add("busy_window_visits", "Average visits in the busiest two hours", heat?.busiest ? count(heat.busiest.average) : null);
  add("quiet_window", "Quietest two hours", heat?.quietest?.label);
  add("quiet_window_visits", "Average visits in the quietest two hours", heat?.quietest ? count(heat.quietest.average) : null);
  add("slow_day", "Slowest day", weekdays.slowest?.weekday);
  add("slow_day_gap", "How far the slowest day is below an average day", weekdays.slowest ? percent(weekdays.slowest.belowAverage) : null);
  add("best_day", "Busiest day", weekdays.best);
  add("rising_day", "Day that has grown most in four weeks", weekdays.rising?.weekday);
  add("rising_day_change", "Growth of that day against the four weeks before", weekdays.rising?.change.text);

  const reviews = board.reviews;
  if (reviews && reviews.average !== null) {
    add("rating", "Average rating", reviews.average.toFixed(1));
    add("new_reviews", "New reviews in 30 days", count(reviews.newInRange));
    const low = reviews.sentiment.neutral + reviews.sentiment.negative;
    if (low > 0) add("low_reviews", `Reviews of 3 stars or fewer (${reviews.sentiment.basis.toLowerCase()})`, count(low));
    const praise = reviews.praise[0];
    if (praise) {
      add("top_praise", "What reviews praise most", praise.theme);
      add("top_praise_count", "Reviews praising it", count(praise.count));
    }
    const complaint = reviews.complaints[0];
    if (complaint) {
      add("top_complaint", "What reviews complain about most", complaint.theme);
      add("top_complaint_count", "Reviews mentioning it", count(complaint.count));
    }
  }
  const web = board.web;
  if (web && web.views > 0) {
    add("web_visitors", "Online visitors in 30 days", count(web.visitors));
    add("web_views", "Listing and website views in 30 days", count(web.views));
    add("web_views_change", "Views compared with the 30 days before", web.viewsChange.direction === "none" ? null : web.viewsChange.text);
    add("conversion", "Visitors who clicked to call, get directions or order", web.conversion === null ? null : percent(web.conversion));
    add("web_clicks", "Calls, directions and order clicks in 30 days", count(web.clicks.total));
    add("top_source", "Where most visitors came from", web.sources[0]?.label);
  }
  const judged = board.promotions.rows.filter((p) => p.verdict === "worked" || p.verdict === "didnt_work");
  const worked = judged.find((p) => p.verdict === "worked");
  const flopped = judged.find((p) => p.verdict === "didnt_work");
  for (const [prefix, label, promo] of [["best_deal", "A promotion that worked", worked], ["weak_deal", "A promotion that didn’t work", flopped]] as const) {
    if (!promo) continue;
    add(prefix, label, `“${promo.title}”`);
    add(`${prefix}_uses`, `${label}: times used since it started`, count(promo.redemptions));
    add(`${prefix}_views`, `${label}: times seen since it started`, count(promo.views));
  }
  const customers = board.customers;
  if (customers && customers.total > 0) {
    add("customers", "Customers in 30 days", count(customers.total));
    add("new_customers", "First-time customers in 30 days", count(customers.newCount));
    add("repeat_rate", "Customers who have come more than once", customers.repeatRate === null ? null : percent(customers.repeatRate));
  }

  const missing = board.sources.filter((s) => s.origin === "none").map((s) => s.id);
  add("sources_connected", "Data sources connected", `${board.sources.length - missing.length} of ${board.sources.length}`);
  add("missing_sources", "Data sources not connected yet", listing(missing.map((id) => SOURCE_WORDS[id])));

  return {
    businessName: board.business.name,
    facts,
    quiet: heat?.quietest ?? null,
    reviewToAnswer: pickReview(extra.reviews, board.range.from, board.range.to),
    runningPromotions: board.promotions.rows.filter((p) => p.running).map((p) => ({ title: p.title })),
    missing,
    awaitingReview: extra.awaitingReview,
  };
}
