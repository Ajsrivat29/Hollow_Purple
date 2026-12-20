/**
 * "What customers keep saying": the themes reviews are tagged with, and what the
 * browser is shown. Models only tag; every count, rank and percentage here is
 * worked out by code. Pure and safe for the browser.
 */
import { z } from "zod";

/** Themes every business has. */
export const BASE_THEMES = ["service_speed", "staff_friendliness", "price", "quality", "cleanliness", "wait_time", "parking", "other"] as const;

/** Extra themes for each kind of business (its "vertical pack"). Keys are the analytics business groups. */
export const THEME_PACKS: Record<"food" | "beauty" | "shops" | "health" | "services", readonly string[]> = {
  food: ["availability", "atmosphere"],
  beauty: ["results", "booking"],
  shops: ["selection", "returns"],
  health: ["explanations", "booking"],
  services: ["communication", "reliability"],
};

export const THEMES: Record<string, { label: string; means: string }> = {
  service_speed: { label: "Service speed", means: "how fast staff serve or finish the work" },
  staff_friendliness: { label: "Staff friendliness", means: "how staff treat people" },
  price: { label: "Price", means: "cost and value for money" },
  quality: { label: "Quality", means: "how good the products or the work are" },
  cleanliness: { label: "Cleanliness", means: "how clean and tidy the place is" },
  wait_time: { label: "Wait time", means: "time spent waiting in a line, for a table or for an appointment" },
  parking: { label: "Parking", means: "finding somewhere to park" },
  availability: { label: "Availability", means: "items running out or being in stock" },
  atmosphere: { label: "Atmosphere", means: "how the place feels: space, noise, comfort" },
  results: { label: "Results", means: "how the cut, colour or treatment turned out" },
  booking: { label: "Booking", means: "getting and keeping appointments" },
  selection: { label: "Selection", means: "range of things to choose from" },
  returns: { label: "Returns", means: "returning or exchanging things" },
  explanations: { label: "Explanations", means: "how clearly things are explained" },
  communication: { label: "Communication", means: "calls, updates and replies" },
  reliability: { label: "Reliability", means: "turning up and doing what was promised" },
  other: { label: "Other", means: "anything else worth knowing" },
};

export function themesFor(group: keyof typeof THEME_PACKS | null): string[] {
  const pack = group ? THEME_PACKS[group] : [];
  return [...BASE_THEMES.filter((t) => t !== "other"), ...pack, "other"];
}

export const SENTIMENTS = ["praise", "complaint", "neutral"] as const;
export type Sentiment = (typeof SENTIMENTS)[number];

/** No theme is shown with fewer reviews than this behind it. */
export const MIN_REVIEWS = 3;
/** The newest written reviews that are read, from the history the dashboard keeps. */
export const MAX_REVIEWS = 100;

export interface ThemeReview {
  id: string;
  /** New Jersey day, YYYY-MM-DD. */
  date: string;
  rating: number;
  source: string;
  text: string;
  /** Copied from `text`, checked by code. */
  quote: string;
  /** A second reader didn't give this review the same tag. */
  disputed: boolean;
}

export interface ThemeView {
  theme: string;
  label: string;
  /** Reviews that say this, of `total`. Counted by code. */
  count: number;
  total: number;
  percent: number;
  /** "14 of 62 reviews mention wait time". */
  statement: string;
  reviews: ThemeReview[];
}

export interface ThemesView {
  mode: "ai" | "rules";
  label: string;
  notes: string[];
  /** Written reviews read so far: what every "of N" counts. */
  basis: number;
  /** Reviews with a star rating and no words: nothing to tag. */
  ratingOnly: number;
  updatedAt: string;
  runId: string | null;
  praise: ThemeView[];
  complaints: ThemeView[];
  /** The most common complaint with enough reviews behind it, or null. */
  fix: { theme: string; label: string; statement: string; suggestion: string | null } | null;
}

export interface ThemesState {
  business: string;
  aiConfigured: boolean;
  /** Whether there is any written review at all. */
  hasReviews: boolean;
  /** Written reviews not read yet. */
  pending: number;
  /** True when something is waiting for the AI and it is fine to start now. */
  auto: boolean;
  /** Why the last try didn't finish, in words for the owner. */
  error: string | null;
  result: ThemesView | null;
}

export const refreshSchema = z.strictObject({ action: z.literal("refresh") });
