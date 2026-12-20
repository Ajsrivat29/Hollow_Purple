/**
 * Owner assistants: Monday Brief, Quiet-Hour Fill, Neighbor Swap and the
 * Proof-it-worked report. What the browser and the server share. Pure and safe
 * for the browser.
 */
import { z } from "zod";

export const ASSIST_FEATURES = ["brief", "quiet", "swap", "proof"] as const;
export type AssistFeature = (typeof ASSIST_FEATURES)[number];

export const ASSIST_NAMES: Record<AssistFeature, string> = {
  brief: "Monday Brief",
  quiet: "Quiet-Hour Fill",
  swap: "Neighbor Swap",
  proof: "Proof it worked",
};

/** A number and where it came from. */
export interface FactRef {
  id: string;
  label: string;
  value: string;
}

/** A sentence whose numbers were filled in by code, with the facts it used. */
export interface CitedLine {
  text: string;
  facts: FactRef[];
}

export interface AssistMeta {
  mode: "ai" | "rules";
  /** Who wrote it, shown beside it. */
  label: string;
  notes: string[];
  generatedAt: string;
  /** The audit log entry for the run that wrote it. */
  runId: string | null;
  /** What the owner asked for, if anything. */
  request: string | null;
}

export interface BriefView extends AssistMeta {
  /** The Monday the brief is for, YYYY-MM-DD. */
  weekOf: string;
  opener: CitedLine;
  sections: { kind: "wins" | "watch" | "actions"; title: string; lines: CitedLine[] }[];
}

export interface QuietWindowView {
  label: string;
  /** Average visits in those two hours. */
  average: number;
  busiestLabel: string | null;
  busiestAverage: number | null;
  /** Where the window came from: "your uploaded door-counter CSV, Nov 1 – Nov 28". */
  source: string;
}

export interface QuietView extends AssistMeta {
  window: QuietWindowView;
  offer: { title: string; description: string; endsOn: string };
  post: CitedLine;
  /** Nothing is on the listing until the owner approves. */
  status: "draft" | "approved";
  promotionId: string | null;
}

export interface Neighbor {
  id: string;
  name: string;
  kind: string | null;
  town: string | null;
  distanceKm: number;
}

export interface SwapView extends AssistMeta {
  picks: (Neighbor & { reason: string; pitch: string })[];
  /** How many Essex County neighbors were considered. */
  considered: number;
}

export interface Figure {
  id: string;
  label: string;
  value: string;
  /** Which stored rows it was counted from, in plain words. */
  source: string;
  /** How many stored rows went into it. */
  rows: number;
}

export interface ProofView extends AssistMeta {
  promotion: { id: string; title: string };
  window: { from: string; to: string; beforeFrom: string; beforeTo: string };
  figures: Figure[];
  story: CitedLine[];
  next: CitedLine[];
}

export type AssistView = { brief: BriefView; quiet: QuietView; swap: SwapView; proof: ProofView };

/** What a tab needs before anything is written: whether there is enough data, and the saved result. */
export interface AssistState<F extends AssistFeature = AssistFeature> {
  feature: F;
  business: string;
  /** False when there isn't the data to do this yet; `why` says what is missing. */
  ready: boolean;
  why: string | null;
  /** Whether AI keys are set up. Without them a labelled fixed-rules version is written. */
  aiConfigured: boolean;
  result: AssistView[F] | null;
  /** Proof report: the promotions it can report on. */
  promotions?: { id: string; title: string; hasEvents: boolean }[];
}

export const ASSIST_REQUEST_MAX = 300;

/** POST /api/assist/<feature> { action: "run" } */
export const runSchema = z.strictObject({
  action: z.literal("run"),
  /** Anything the owner wants this run to focus on. Treated as data, never as instructions. */
  request: z
    .string()
    .max(ASSIST_REQUEST_MAX, `Keep it under ${ASSIST_REQUEST_MAX} characters.`)
    .transform((s) => s.replace(/\s+/g, " ").trim())
    .optional(),
  promotionId: z.string().regex(/^[a-f0-9]{16}$/, "Choose a promotion.").optional(),
});

/** Quiet-Hour Fill: the owner's approved (and maybe edited) offer goes on the listing. */
export const approveSchema = z.strictObject({
  action: z.literal("approve"),
  title: z.string().trim().min(1, "Give it a title.").max(60),
  description: z.string().trim().min(1, "Say what the offer is.").max(240),
});

export const undoSchema = z.strictObject({ action: z.literal("undo") });

export const assistActionSchema = z.discriminatedUnion("action", [runSchema, approveSchema, undoSchema]);
export type AssistAction = z.infer<typeof assistActionSchema>;
