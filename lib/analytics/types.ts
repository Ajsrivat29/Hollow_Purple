/**
 * What the Owner Analytics dashboard is made of. Shared by the server, which
 * builds it, and the browser, which draws it. No server-only imports.
 *
 * Nothing in here lets the browser name a business: the server decides which one
 * from the signed-in session, and switching is by position in the owner's own list.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { z } from "zod";

export const RANGE_KEYS = ["today", "7d", "30d", "custom"] as const;
export type RangeKey = (typeof RANGE_KEYS)[number];

/** How far back any number on the dashboard can look. */
export const HISTORY_DAYS = 180;
/** Benchmarks are shown only when at least this many other businesses contribute. */
export const BENCHMARK_MIN = 5;

export const SOURCE_IDS = ["foot_traffic", "pos", "reviews", "web", "promotions"] as const;
export type SourceId = (typeof SOURCE_IDS)[number];
export const UPLOAD_SOURCES = ["foot_traffic", "pos", "reviews"] as const;
export type UploadSource = (typeof UPLOAD_SOURCES)[number];

/** What an uploaded file should look like. */
export const CSV_EXAMPLES: Record<UploadSource, string> = {
  foot_traffic: "timestamp,visits,customer_id\n2026-11-30 09:15,3,\n2026-11-30 12:40,1,card-1182",
  pos: "timestamp,amount,customer_id\n2026-11-30 09:15,12.50,\n2026-11-30 12:40,8.00,card-1182",
  reviews: 'date,rating,text\n2026-11-28,5,"Friendly staff and quick service"\n2026-11-29,3,Long wait',
};

/* ─────────────────────────────── requests ────────────────────────────── */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-31.");

/** Query strings are strict: an unknown parameter (such as a business id) is refused, not ignored. */
export const rangeQuerySchema = z.strictObject({
  range: z.enum(RANGE_KEYS).default("30d"),
  from: day.optional(),
  to: day.optional(),
});
export type RangeQuery = z.infer<typeof rangeQuerySchema>;

export const exportQuerySchema = rangeQuerySchema.extend({ format: z.enum(["csv", "pdf"]) });
export const noQuerySchema = z.strictObject({});

export const switchBusinessSchema = z.strictObject({ position: z.number().int().min(0).max(99) });
export const insightActionSchema = z.strictObject({ insightId: z.string().regex(/^[a-f0-9]{16}$/, "Unknown recommendation.") });
export const importSchema = z.strictObject({ source: z.enum(UPLOAD_SOURCES), csv: z.string().min(1, "Choose a file.").max(900_000, "That file is too large. Keep it under 900 KB.") });
export const removeImportSchema = z.strictObject({ source: z.enum(UPLOAD_SOURCES) });
export const redemptionSchema = z.strictObject({
  promotionId: z.string().regex(/^[a-f0-9]{16}$/, "Unknown promotion."),
  count: z.number().int().min(1, "Enter at least 1.").max(500, "That’s a lot at once. Enter 500 or fewer."),
  /** Total sales from these redemptions, in dollars. */
  amount: z.number().min(0).max(100_000).optional(),
});

/** Public: a click on a listing's own buttons. Counted only for claimed businesses. */
export const CLICK_ACTIONS = ["call", "directions", "order"] as const;
export type ClickAction = (typeof CLICK_ACTIONS)[number];

/* ─────────────────────────────── the page ────────────────────────────── */

export type DataOrigin = "demo" | "upload" | "live" | "none";

export interface DateRange {
  key: RangeKey;
  from: string;
  to: string;
  days: number;
  /** "Last 30 days", "Nov 1 – Nov 14". */
  label: string;
}

export interface Change {
  /** Fraction, for example 0.18. Null when there is nothing to compare with. */
  ratio: number | null;
  direction: "up" | "down" | "flat" | "none";
  /** "up 18%", "down 5%", "no change", "no earlier data". */
  text: string;
}

export interface SourceStatus {
  id: SourceId;
  label: string;
  origin: DataOrigin;
  /** What is happening with this source, or how to connect it. */
  detail: string;
  canUpload: boolean;
}

export interface Metric {
  value: number;
  previous: number | null;
  change: Change;
  origin: DataOrigin;
}

export interface TodaySection {
  day: string;
  weekday: string;
  /** Visits in person, if a foot traffic source is connected. */
  visits: Metric | null;
  websiteViews: Metric;
  revenue: Metric | null;
  rating: { value: number; count: number; origin: DataOrigin } | null;
}

export interface TrafficWindow {
  weekday: number;
  startHour: number;
  endHour: number;
  /** Average visits in this window on that weekday. */
  average: number;
  label: string;
}

export interface HeatmapSection {
  origin: DataOrigin;
  from: string;
  to: string;
  note: string | null;
  hours: number[];
  rows: { weekday: string; closed: boolean; values: number[] }[];
  max: number;
  busiest: TrafficWindow | null;
  quietest: TrafficWindow | null;
}

export interface ReviewItem {
  date: string;
  rating: number;
  text: string;
}

export interface ReviewsSection {
  origin: DataOrigin;
  average: number | null;
  count: number;
  trend: { week: string; label: string; average: number | null; count: number }[];
  newInRange: number;
  newAverage: number | null;
  sentiment: { positive: number; neutral: number; negative: number; basis: string };
  praise: { theme: string; count: number }[];
  complaints: { theme: string; count: number }[];
  recent: ReviewItem[];
}

export interface WebSection {
  origin: DataOrigin;
  views: number;
  /** Each person counts once per day. */
  visitors: number;
  viewsChange: Change;
  series: { label: string; views: number; visitors: number }[];
  pages: { label: string; views: number }[];
  sources: { label: string; count: number; share: number }[];
  clicks: { call: number; directions: number; order: number; total: number };
  /** Share of visitors who clicked to call, get directions or order. */
  conversion: number | null;
}

export type Verdict = "worked" | "didnt_work" | "too_early" | "unknown";

export interface PromotionRow {
  id: string;
  title: string;
  running: boolean;
  endsOn: string;
  views: number;
  redemptions: number;
  revenue: number | null;
  revenueEstimated: boolean;
  verdict: Verdict;
  reason: string;
}

export interface PromotionsSection {
  origin: DataOrigin;
  rows: PromotionRow[];
}

export interface CustomersSection {
  origin: DataOrigin;
  total: number;
  newCount: number;
  returningCount: number;
  /** Share of this period's customers who have visited more than once. */
  repeatRate: number | null;
  topDays: { weekday: string; averageVisits: number }[];
  topDaysNote: string;
}

export type Unit = "count" | "money" | "rating";

export interface CompareRow {
  id: "visits" | "revenue" | "websiteVisitors" | "clicks" | "newReviews" | "rating";
  label: string;
  unit: Unit;
  thisWeek: number | null;
  lastWeek: number | null;
  change: Change;
  /** Anonymous average of similar businesses, or null when it isn't shown. */
  local: number | null;
}

export interface CompareSection {
  rows: CompareRow[];
  benchmark: { available: boolean; note: string };
}

export interface Dashboard {
  business: { name: string; group: string };
  /** The signed-in owner's own businesses, for switching. Positions, never ids. */
  businesses: { position: number; name: string; active: boolean }[];
  range: DateRange;
  generatedAt: string;
  demo: boolean;
  sources: SourceStatus[];
  today: TodaySection;
  heatmap: HeatmapSection | null;
  reviews: ReviewsSection | null;
  web: WebSection | null;
  promotions: PromotionsSection;
  customers: CustomersSection | null;
  compare: CompareSection;
}

export interface DashboardResponse {
  dashboard: Dashboard;
}

/* ─────────────────────────────── insights ────────────────────────────── */

export const ACTION_TYPES = ["create_promotion", "draft_review_reply", "draft_post", "connect_data"] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

export const SUMMARY_KEYS = ["traffic", "reviews", "web", "promotions", "customers"] as const;
export type SummaryKey = (typeof SUMMARY_KEYS)[number];

export interface FactView {
  id: string;
  label: string;
  value: string;
}

export interface CitedText {
  text: string;
  facts: FactView[];
}

export interface InsightView {
  id: string;
  title: string;
  text: string;
  facts: FactView[];
  action: { type: ActionType; label: string; preview: string };
  done: { message: string; draft: string | null; canUndo: boolean } | null;
}

export interface InsightsView {
  /** "ai": written by a model from the cited numbers. "rules": written by fixed rules. */
  mode: "ai" | "rules";
  label: string;
  generatedAt: string;
  headline: CitedText | null;
  insights: InsightView[];
  summaries: Partial<Record<SummaryKey, CitedText>>;
}

export interface InsightsResponse {
  insights: InsightsView;
}
