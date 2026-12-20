/**
 * CSV and PDF versions of one owner's dashboard. Both are built only from a
 * dashboard and rows that were already loaded for the signed-in business.
 */
import type { Dashboard, InsightsView } from "../../analytics/types.ts";
import type { Sources } from "./adapters.ts";
import { toCsv } from "./csv.ts";
import { money } from "./facts.ts";
import { pdfDocument, type Line } from "./pdf.ts";
import type { MetricRow } from "./rows.ts";
import { dayList, localTime, shortDay } from "./time.ts";

const VERDICTS = { worked: "Worked", didnt_work: "Didn’t work", too_early: "Too early to say", unknown: "Not enough information" };

const ORIGINS = { demo: "demo data", upload: "your CSV", live: "recorded", none: "not connected" };

function daily(sources: Sources, from: string, to: string): (string | number | null)[][] {
  const columns: [string, keyof Sources, MetricRow["metric"], string][] = [
    ["visits", "foot_traffic", "visit", "Visits"],
    ["revenue", "pos", "sale", "Revenue (dollars)"],
    ["page_views", "web", "page_view", "Listing and website views"],
    ["action_clicks", "web", "action_click", "Calls, directions and order clicks"],
    ["new_reviews", "reviews", "review", "New reviews"],
    ["redemptions", "promotions", "promo_redemption", "Promotion redemptions"],
  ];
  const out: (string | number | null)[][] = [];
  for (const [metric, source, rowMetric, label] of columns) {
    const loaded = sources[source];
    if (loaded.origin === "none") continue;
    const totals = new Map<string, number>(dayList(from, to).map((d) => [d, 0]));
    for (const r of loaded.rows) {
      if (r.metric !== rowMetric) continue;
      const day = localTime(r.ts).day;
      if (!totals.has(day)) continue;
      totals.set(day, totals.get(day)! + (rowMetric === "review" || rowMetric === "page_view" || rowMetric === "action_click" ? 1 : r.value));
    }
    for (const [day, total] of totals) out.push(["daily", day, label, metric, Math.round(total * 100) / 100, ORIGINS[loaded.origin]]);
  }
  return out;
}

export function buildCsv(board: Dashboard, sources: Sources, insights: InsightsView | null): string {
  const rows: (string | number | null)[][] = [["section", "date", "item", "metric", "value", "data"]];
  const { range } = board;
  rows.push(["report", "", board.business.name, "period", `${range.from} to ${range.to}`, ""]);
  rows.push(...daily(sources, range.from, range.to));
  for (const r of board.compare.rows) {
    rows.push(["compare", "", r.label, "last_7_days", r.thisWeek, ""]);
    rows.push(["compare", "", r.label, "7_days_before", r.lastWeek, ""]);
    if (r.local !== null) rows.push(["compare", "", r.label, "similar_businesses_average", r.local, "anonymous"]);
  }
  if (board.heatmap) {
    for (const [weekday, row] of board.heatmap.rows.entries()) {
      row.values.forEach((value, i) => rows.push(["busy_times", "", `${board.heatmap!.rows[weekday].weekday} ${board.heatmap!.hours[i]}:00`, "average_visits", value, ORIGINS[board.heatmap!.origin]]));
    }
  }
  if (board.reviews) {
    rows.push(["reviews", "", "all", "average_rating", board.reviews.average, ORIGINS[board.reviews.origin]]);
    for (const review of board.reviews.recent) rows.push(["reviews", review.date, review.text, "stars", review.rating, ORIGINS[board.reviews.origin]]);
  }
  if (board.web) {
    for (const s of board.web.sources) rows.push(["traffic_sources", "", s.label, "visitors", s.count, ORIGINS[board.web.origin]]);
    for (const p of board.web.pages) rows.push(["top_pages", "", p.label, "views", p.views, ORIGINS[board.web.origin]]);
  }
  for (const p of board.promotions.rows) {
    rows.push(["promotions", p.endsOn, p.title, "views", p.views, ORIGINS[board.promotions.origin]]);
    rows.push(["promotions", p.endsOn, p.title, "redemptions", p.redemptions, ORIGINS[board.promotions.origin]]);
    rows.push(["promotions", p.endsOn, p.title, p.revenueEstimated ? "estimated_revenue" : "revenue", p.revenue, ORIGINS[board.promotions.origin]]);
    rows.push(["promotions", p.endsOn, p.title, "verdict", VERDICTS[p.verdict], ""]);
  }
  if (board.customers) {
    for (const [metric, value] of [["customers", board.customers.total], ["new", board.customers.newCount], ["returning", board.customers.returningCount]] as const) {
      rows.push(["customers", "", range.label, metric, value, ORIGINS[board.customers.origin]]);
    }
  }
  for (const i of insights?.insights ?? []) rows.push(["recommendations", "", i.title, insights!.mode === "ai" ? "ai_generated" : "rule_based", i.text, ""]);
  return toCsv(rows);
}

export function buildPdf(board: Dashboard, insights: InsightsView | null): Buffer {
  const lines: Line[] = [];
  const heading = (text: string) => lines.push({ text, size: 13, bold: true, gap: 12 });
  const say = (text: string) => lines.push({ text });
  const demo = board.demo ? " · Includes demo data" : "";

  lines.push({ text: board.business.name, size: 20, bold: true });
  say(`Owner Analytics · ${board.range.label} (${shortDay(board.range.from)} – ${shortDay(board.range.to)}) · New Jersey time${demo}`);

  if (insights?.headline) {
    heading("Headline");
    say(insights.headline.text);
  }
  heading("Today");
  const t = board.today;
  if (t.visits) say(`Visits: ${t.visits.value} (${t.visits.change.text} compared with last ${t.weekday} by this time)`);
  say(`Listing and website views: ${t.websiteViews.value}`);
  if (t.revenue) say(`Revenue: ${money(t.revenue.value)}`);
  if (t.rating) say(`Rating: ${t.rating.value.toFixed(1)} from ${t.rating.count} reviews`);

  heading("Last 7 days compared");
  for (const r of board.compare.rows) {
    if (r.thisWeek === null) continue;
    const show = (v: number | null) => (v === null ? "–" : r.unit === "money" ? money(v) : r.unit === "rating" ? v.toFixed(1) : String(v));
    say(`${r.label}: ${show(r.thisWeek)}; before: ${show(r.lastWeek)} (${r.change.text})${r.local === null ? "" : `; similar businesses: ${show(r.local)}`}`);
  }
  if (board.heatmap?.busiest) {
    heading("Busy and quiet times");
    say(`Busiest: ${board.heatmap.busiest.label}. Quietest: ${board.heatmap.quietest?.label ?? "–"}.`);
  }
  if (board.reviews) {
    heading("Reviews");
    say(`Average ${board.reviews.average?.toFixed(1) ?? "–"} from ${board.reviews.count} reviews; ${board.reviews.newInRange} new in this period.`);
    if (board.reviews.praise.length) say(`Praise: ${board.reviews.praise.map((p) => `${p.theme} (${p.count})`).join(", ")}`);
    if (board.reviews.complaints.length) say(`Complaints: ${board.reviews.complaints.map((p) => `${p.theme} (${p.count})`).join(", ")}`);
    for (const r of board.reviews.recent.slice(0, 5)) say(`${shortDay(r.date)}, ${r.rating} of 5: ${r.text || "(no words)"}`);
  }
  if (board.web) {
    heading("Listing and website");
    say(`${board.web.views} views from ${board.web.visitors} visitors (${board.web.viewsChange.text}).`);
    say(`Clicks: ${board.web.clicks.call} call, ${board.web.clicks.directions} directions, ${board.web.clicks.order} order or book.`);
    if (board.web.sources.length) say(`Visitors came from: ${board.web.sources.map((s) => `${s.label} ${Math.round(s.share * 100)}%`).join(", ")}.`);
  }
  if (board.promotions.rows.length) {
    heading("Promotions (each over its whole run)");
    for (const p of board.promotions.rows) {
      say(`${p.title}: ${p.views} views, ${p.redemptions} redemptions${p.revenue === null ? "" : `, ${money(p.revenue)}${p.revenueEstimated ? " (estimated)" : ""}`}. ${VERDICTS[p.verdict]}.`);
    }
  }
  if (board.customers) {
    heading("Customers");
    say(`${board.customers.total} customers: ${board.customers.newCount} new, ${board.customers.returningCount} returning.`);
  }
  if (insights?.insights.length) {
    heading(`Recommendations (${insights.label})`);
    for (const i of insights.insights) {
      lines.push({ text: i.title, bold: true, gap: 4 });
      say(i.text);
      say(`Numbers used: ${i.facts.map((f) => `${f.label}: ${f.value}`).join("; ")}`);
    }
  }
  return pdfDocument(lines);
}
