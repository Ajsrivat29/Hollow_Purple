/**
 * The build pipeline.
 *
 *   Planner (Gemini) gives each writer its own task
 *     → 3 Writer variants in parallel (Groq, OpenRouter, NVIDIA)
 *     → deterministic checks on each
 *     → Critic (Gemini, a separate call) picks the best and says pass or fail
 *     → up to 3 fix rounds (Writer revises, checks run again, Critic re-judges)
 *     → if it still fails, the remaining issues go back to the owner
 *
 * Logging records which model did each step (provider, model, fallback,
 * calls). It never records keys, prompts, facts, or personal data.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { buildPage } from "../sites/build.ts";
import { errorMessages, hasErrors } from "../../sites/checks.ts";
import type { CheckIssue, IntakeFacts, Plan, SiteCopy, SiteDraft } from "../../sites/schemas.ts";
import {
  regenerateSection,
  reviseCopy,
  runCritic,
  runPlanner,
  runWriter,
  type Candidate,
  type RegenerableSection,
  type StepMeta,
} from "./agents.ts";
import { AiUnavailableError, type AiClient } from "./providers.ts";

export const MAX_FIX_ROUNDS = 3;
export const WRITER_VARIANT_COUNT = 3;

export interface PipelineLogEvent {
  requestId: string;
  step: StepMeta["step"];
  provider: string;
  model: string;
  fellBack: boolean;
  calls: number;
}

export interface PipelineDeps {
  client: AiClient;
  log?: (event: PipelineLogEvent) => void;
  now?: () => Date;
  requestId?: string;
}

export interface PipelineResult {
  /** "ok": passed every check and the critic. "needs_owner": issues are returned for the owner to resolve. */
  status: "ok" | "needs_owner";
  draft: SiteDraft;
  /** The page as built from the draft. Not yet saved or published. */
  html: string;
  /** Problems left for the owner when status is needs_owner. */
  issues: CheckIssue[];
  /** The critic's last reasons. */
  criticReasons: string[];
  /** Whether the critic actually reviewed the final draft. */
  reviewed: boolean;
  fixRounds: number;
  steps: StepMeta[];
}

function recorder(deps: PipelineDeps) {
  const steps: StepMeta[] = [];
  const requestId = deps.requestId ?? "-";
  return {
    steps,
    add(step: StepMeta) {
      steps.push(step);
      deps.log?.({ requestId, step: step.step, provider: step.provider, model: step.model, fellBack: step.fellBack, calls: step.calls });
    },
  };
}

interface Built {
  copy: SiteCopy;
  html: string;
  issues: CheckIssue[];
}

function build(businessId: string, facts: IntakeFacts, copy: SiteCopy, plan: Plan): Built {
  const page = buildPage({ businessId, facts, copy, plan, indexable: false });
  return { copy, html: page.html, issues: page.issues };
}

function toDraft(
  facts: IntakeFacts,
  plan: Plan,
  built: Built,
  variant: number | undefined,
  needsOwner: boolean,
  now: Date,
  previous?: SiteDraft,
): SiteDraft {
  const stamp = now.toISOString();
  return {
    version: 1,
    facts,
    plan,
    copy: built.copy,
    ...(variant !== undefined ? { variant } : {}),
    generatedAt: previous?.generatedAt ?? stamp,
    updatedAt: stamp,
    issues: built.issues,
    needsOwnerAttention: needsOwner,
  };
}

export async function generateSite(
  deps: PipelineDeps,
  input: { businessId: string; facts: IntakeFacts },
): Promise<PipelineResult> {
  const { businessId, facts } = input;
  const { client } = deps;
  const now = deps.now?.() ?? new Date();
  const rec = recorder(deps);

  // 1. Plan.
  const planned = await runPlanner(client, facts);
  rec.add(planned.step);
  const plan = planned.plan;

  // 2. Three writer variants at the same time. One failing is fine; all failing is not.
  const settled = await Promise.allSettled(
    Array.from({ length: WRITER_VARIANT_COUNT }, (_, v) => runWriter(client, facts, plan, v)),
  );
  const drafts: { variant: number; built: Built }[] = [];
  const failures: string[] = [];
  settled.forEach((s, variant) => {
    if (s.status === "fulfilled") {
      rec.add(s.value.step);
      drafts.push({ variant, built: build(businessId, facts, s.value.copy, plan) });
    } else {
      failures.push(...(s.reason instanceof AiUnavailableError ? s.reason.failures : ["writer failed"]));
    }
  });
  if (drafts.length === 0) throw new AiUnavailableError([...new Set(failures)]);

  // 3. Only drafts that pass the deterministic checks go to the critic.
  const clean = drafts.filter((d) => !hasErrors(d.built.issues));
  const pool = clean.length > 0 ? clean : [...drafts].sort((a, b) => errorMessages(a.built.issues).length - errorMessages(b.built.issues).length).slice(0, 1);

  let current = pool[0];
  let reviewed = false;
  let criticReasons: string[] = [];
  let problems: string[] = [];
  let passed = false;

  const judge = async (candidates: { variant: number; built: Built }[]) => {
    const asCandidates: Candidate[] = candidates.map((c) => ({ copy: c.built.copy, issues: c.built.issues }));
    const { verdict, step } = await runCritic(client, facts, asCandidates);
    rec.add(step);
    return { verdict, picked: candidates[verdict.best] ?? candidates[0] };
  };

  if (clean.length > 0) {
    try {
      const { verdict, picked } = await judge(clean);
      current = picked;
      reviewed = true;
      criticReasons = verdict.reasons;
      passed = verdict.pass;
      problems = [...verdict.reasons, ...verdict.fixes];
    } catch (err) {
      if (!(err instanceof AiUnavailableError)) throw err;
      // Every provider failed the review. Keep the draft with the fewest issues and say it was not reviewed.
      criticReasons = ["The automatic review was unavailable, so this draft has not been reviewed. Please read it carefully."];
    }
  } else {
    problems = errorMessages(current.built.issues);
  }

  // 4. Fix rounds. Each: revise → deterministic checks → critic again.
  let rounds = 0;
  while (!(passed && !hasErrors(current.built.issues)) && rounds < MAX_FIX_ROUNDS && (reviewed || clean.length === 0)) {
    rounds++;
    const allProblems = [...new Set([...errorMessages(current.built.issues), ...problems])];
    if (allProblems.length === 0) break;
    let revised;
    try {
      revised = await reviseCopy(client, facts, plan, current.built.copy, allProblems, current.variant);
    } catch (err) {
      if (err instanceof AiUnavailableError) break;
      throw err;
    }
    rec.add(revised.step);
    current = { variant: current.variant, built: build(businessId, facts, revised.copy, plan) };
    if (hasErrors(current.built.issues)) {
      problems = errorMessages(current.built.issues);
      passed = false;
      continue;
    }
    try {
      const { verdict } = await judge([current]);
      reviewed = true;
      criticReasons = verdict.reasons;
      passed = verdict.pass;
      problems = [...verdict.reasons, ...verdict.fixes];
    } catch (err) {
      if (!(err instanceof AiUnavailableError)) throw err;
      reviewed = false;
      criticReasons = ["The automatic review was unavailable, so this draft has not been reviewed. Please read it carefully."];
      break;
    }
  }

  const remaining = current.built.issues.filter((i) => i.severity === "error");
  const ok = passed && reviewed && remaining.length === 0;
  const issues: CheckIssue[] = [...current.built.issues];
  if (!ok && !hasErrors(issues)) {
    // The critic still had concerns, or never reviewed it: tell the owner in plain words.
    for (const reason of criticReasons.slice(0, 6)) issues.push({ severity: "warning", code: "critic", message: reason });
  }

  const finalBuilt: Built = { ...current.built, issues };
  return {
    status: ok ? "ok" : "needs_owner",
    draft: toDraft(facts, plan, finalBuilt, current.variant, !ok, now),
    html: current.built.html,
    issues,
    criticReasons,
    reviewed,
    fixRounds: rounds,
    steps: rec.steps,
  };
}

/** Rebuilds the page from edited facts or copy. No AI. Used by "save edits". */
export function rebuildFromDraft(
  businessId: string,
  draft: SiteDraft,
  now = new Date(),
): { draft: SiteDraft; html: string; issues: CheckIssue[] } {
  const page = buildPage({ businessId, facts: draft.facts, copy: draft.copy, plan: draft.plan, indexable: false });
  const next: SiteDraft = {
    ...draft,
    updatedAt: now.toISOString(),
    issues: page.issues,
    needsOwnerAttention: hasErrors(page.issues),
  };
  return { draft: next, html: page.html, issues: page.issues };
}

/**
 * Rewrites one section with the writer. The model can only change that
 * section's own fields; the page is rebuilt and checked, and if the checks
 * fail the section is revised once more before the result is returned.
 */
export async function regenerateDraftSection(
  deps: PipelineDeps,
  input: { businessId: string; draft: SiteDraft; section: RegenerableSection; note?: string },
): Promise<{ draft: SiteDraft; html: string; issues: CheckIssue[]; steps: StepMeta[] }> {
  const { businessId, draft, section, note } = input;
  const { client } = deps;
  const rec = recorder(deps);
  const plan = draft.plan ?? { angle: "Describe the business plainly.", tone: "plain", sections: ["about", "services", "hours", "contact"], emphasis: [] };

  let result = await regenerateSection(client, draft.facts, plan, draft.copy, section, note, draft.variant ?? 0);
  rec.add(result.step);
  let built = build(businessId, draft.facts, result.copy, plan);

  if (hasErrors(built.issues)) {
    try {
      const revised = await reviseCopy(client, draft.facts, plan, result.copy, errorMessages(built.issues), draft.variant ?? 0);
      rec.add(revised.step);
      // Keep the revision only for this section's fields; other sections stay as the owner had them.
      result = { copy: mergeSection(draft.copy, revised.copy, section), step: revised.step };
      built = build(businessId, draft.facts, result.copy, plan);
    } catch (err) {
      if (!(err instanceof AiUnavailableError)) throw err;
    }
  }

  const next: SiteDraft = {
    ...draft,
    copy: built.copy,
    updatedAt: (deps.now?.() ?? new Date()).toISOString(),
    issues: built.issues,
    needsOwnerAttention: hasErrors(built.issues),
  };
  return { draft: next, html: built.html, issues: built.issues, steps: rec.steps };
}

const FIELDS: Record<RegenerableSection, (keyof SiteCopy)[]> = {
  hero: ["heroHeadline", "heroSubheadline"],
  about: ["aboutTitle", "aboutParagraphs"],
  services: ["servicesIntro", "serviceBlurbs"],
  cta: ["ctaLabel"],
  meta: ["metaDescription"],
};

function mergeSection(base: SiteCopy, revised: SiteCopy, section: RegenerableSection): SiteCopy {
  const out = { ...base } as Record<string, unknown>;
  for (const f of FIELDS[section]) out[f] = (revised as Record<string, unknown>)[f];
  return out as SiteCopy;
}
