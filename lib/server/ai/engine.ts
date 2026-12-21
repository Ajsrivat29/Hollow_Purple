/**
 * The orchestrator engine behind Monday Brief, Quiet-Hour Fill, Neighbor Swap,
 * the Proof-it-worked report and "What customers keep saying".
 *
 *   Planner (Gemini)   a JSON plan: steps with ids, kinds and dependencies.
 *                      Validated; an invalid plan goes back with its problems
 *                      (the AI client's repair loop) and code fixes what it safely
 *                      can (case, self-dependencies).
 *     → Workers        one step per writer (Groq, OpenRouter, NVIDIA), dealt out
 *                      evenly. Steps with no unfinished dependencies run at the
 *                      same time; the rest wait for what they need.
 *     → Reviewer       Gemini, a separate call, scores every output 1 to 5.
 *                      Under 4 is refused: the same writer tries again with the
 *                      reviewer's problem (twice), then another writer gets it,
 *                      then the step is escalated and the run ends with an honest
 *                      error. Nothing is ever replaced by fixed text.
 *
 * Failover. Each worker call has a heartbeat: a writer that doesn't answer in
 * time, or answers with an error such as a bad key, is marked down. Its
 * unfinished steps, including ones not started yet, are split equally among the
 * writers still working (Gemini is asked to split them; code checks the split is
 * fair and does it itself if not). Finished outputs are kept. A downed writer is
 * passed over by the AI client until its cooldown ends, then tried again: that is
 * the recovery.
 *
 * Budget. `allow()` is asked before every model job; when it says no, the run
 * stops with "budget". The whole run has a time limit too.
 *
 * Every call is attributed to its step in the audit log (./audit.ts).
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { z } from "zod";

import { WRITER_AGENTS, type AiProvider, type AiRole } from "../../../config/ai-models.ts";
import { inStep, recordEvent, recordScore } from "./audit.ts";
import { AiProviderError, AiUnavailableError, type AiClient, type JsonResult } from "./providers.ts";

/** A score under this is refused and the step written again. */
export const PASS_SCORE = 4;
/** Rewrites by the same writer after a refusal, before the step goes to another writer. */
export const STEP_RETRIES = 2;

export const ENGINE_TIMING = {
  budgetMs: 75_000,
  /** One worker call: missing it counts as a missed heartbeat. */
  heartbeatMs: 25_000,
  planMs: 20_000,
  reviewMs: 20_000,
};

export interface EngineStep<K extends string = string> {
  id: string;
  kind: K;
  focus: string;
  dependsOn: string[];
}

export interface WorkSpec<T> {
  system: string;
  prompt: string;
  schema: z.ZodType<T>;
}

export interface EngineTask<K extends string, T> {
  feature: string;
  roles: { planner: AiRole; worker: AiRole; reviewer: AiRole };
  kinds: readonly K[];
  /** Kinds every plan must contain. */
  required: readonly K[];
  /** Dependencies code adds whatever the plan says: [kind, kind it needs]. */
  mustFollow?: readonly [K, K][];
  plan: { system: string; prompt: string };
  /** True when the order is the task's alone (mustFollow): any dependency the planner adds is ignored. */
  fixedOrder?: boolean;
  /** What a writer is asked for one step, given the accepted outputs of the steps it depends on, and which writer it is. */
  work: (step: EngineStep<K>, inputs: { step: EngineStep<K>; output: T; agent: AiProvider }[], redo: { output: T; problem: string } | null, agent: AiProvider) => WorkSpec<T>;
  /** The reviewer's instructions and how one output reads to it. */
  review: { system: string; context: string; show: (step: EngineStep<K>, output: T) => string };
}

export interface StepResult<K extends string, T> {
  step: EngineStep<K>;
  output: T;
  agent: AiProvider;
  model: string;
  score: number;
  problem: string;
  /** Worker jobs this step took, rewrites included. */
  attempts: number;
  /** The writers that had it, in order. */
  agents: AiProvider[];
}

export interface EngineResult<K extends string, T> {
  plan: EngineStep<K>[];
  planner: AiProvider;
  reviewer: AiProvider;
  steps: StepResult<K, T>[];
  /** Plain sentences for the owner: a writer that stopped, a step written again. */
  notes: string[];
}

export type EngineFailureReason = "ai_down" | "escalated" | "budget" | "out_of_time";

/** The run could not produce reviewed AI output. Shown to the owner as an honest error. */
export class EngineFailure extends Error {
  constructor(
    readonly reason: EngineFailureReason,
    message: string,
    readonly step?: string,
  ) {
    super(message);
    this.name = "EngineFailure";
  }
}

export interface EngineDeps {
  client: AiClient;
  now?: () => number;
  /** Asked before each model job. False ends the run with "budget". */
  allow?: () => boolean | Promise<boolean>;
  timing?: Partial<typeof ENGINE_TIMING>;
  /** Fixed words only. */
  log?: (line: string) => void;
  /** Told as each step passes review, so finished work can be kept even if the run fails later. */
  onAccept?: (step: { step: EngineStep; output: unknown; agent: AiProvider }) => void;
}

const NAMES: Record<string, string> = { gemini: "Gemini", groq: "Groq", openrouter: "OpenRouter", nvidia: "NVIDIA" };

class OutOfTime extends Error {}
function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const clock = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new OutOfTime()), Math.max(0, ms));
  });
  return Promise.race([work, clock]).finally(() => clearTimeout(timer));
}

/* ───────────────────────────────── plan ──────────────────────────────── */

const PLAN_RULES = `Reply with ONE JSON object: {"steps":[{"id":"s1","kind":"...","focus":"a few words on what this step must get right","dependsOn":["ids of steps whose output it needs"]}]}
Ids are "s1", "s2" and so on. A step may only depend on steps listed in the plan, never on itself, and there must be no loops. Steps that don't need each other must not depend on each other, so they can run at the same time.`;

/** The plan's schema: known kinds, unique ids, real dependencies, no loops, every required kind. */
export function planSchema<K extends string>(kinds: readonly K[], required: readonly K[]) {
  const step = z.object({
    id: z.string().trim().min(1).max(12),
    kind: z.preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() : v), z.enum(kinds as unknown as [K, ...K[]])),
    focus: z.string().trim().max(200).default(""),
    dependsOn: z.array(z.string().trim()).max(8).default([]),
  });
  return z
    .object({ steps: z.array(step).min(1).max(8) })
    .transform((plan) => ({ steps: plan.steps.map((s) => ({ ...s, dependsOn: [...new Set(s.dependsOn.filter((d) => d !== s.id))] })) }))
    .superRefine((plan, ctx) => {
      const issue = (message: string) => ctx.addIssue({ code: "custom", path: ["steps"], message });
      const ids = plan.steps.map((s) => s.id);
      const twice = ids.find((id, i) => ids.indexOf(id) !== i);
      if (twice) return issue(`the id ${twice} is used twice`);
      for (const s of plan.steps) {
        const unknown = s.dependsOn.find((d) => !ids.includes(d));
        if (unknown) return issue(`${s.id} depends on ${unknown}, which is not in the plan`);
      }
      if (hasLoop(plan.steps)) return issue("the dependencies go round in a loop");
      const missing = required.filter((k) => !plan.steps.some((s) => s.kind === k));
      if (missing.length) issue(`the plan needs a step of each kind: ${missing.join(", ")}`);
      const repeated = kinds.find((k) => plan.steps.filter((s) => s.kind === k).length > 1);
      if (repeated) issue(`only one step of kind ${repeated}`);
    });
}

function hasLoop(steps: { id: string; dependsOn: string[] }[]): boolean {
  const state = new Map<string, "open" | "done">();
  const byId = new Map(steps.map((s) => [s.id, s]));
  const visit = (id: string): boolean => {
    if (state.get(id) === "done") return false;
    if (state.get(id) === "open") return true;
    state.set(id, "open");
    const looped = (byId.get(id)?.dependsOn ?? []).some(visit);
    state.set(id, "done");
    return looped;
  };
  return steps.some((s) => visit(s.id));
}

/** Code's own additions: dependencies the task always needs, whatever the plan said. */
function withRequiredOrder<K extends string>(steps: EngineStep<K>[], mustFollow: readonly [K, K][] = []): EngineStep<K>[] {
  return steps.map((s) => {
    const needs = mustFollow.filter(([kind]) => kind === s.kind).flatMap(([, before]) => steps.filter((o) => o.kind === before).map((o) => o.id));
    return { ...s, dependsOn: [...new Set([...s.dependsOn, ...needs])] };
  });
}

/* ──────────────────────────────── review ─────────────────────────────── */

const REVIEW_RULES = `Score each output from 1 (unusable) to 5 (excellent) and set "ok". Give "problem": at most 20 plain words saying what must change, whenever the score is under 5.
Reply with ONE JSON object: {"reviews":[{"id":"s1","ok":true,"score":5,"problem":""}]} with exactly one review for each output.`;

function reviewSchema(ids: string[]) {
  return z
    .object({
      reviews: z
        .array(z.object({ id: z.string(), ok: z.boolean(), score: z.coerce.number().int().min(1).max(5), problem: z.string().nullish().transform((p) => (p ?? "").slice(0, 300)) }))
        .max(16),
    })
    .superRefine((r, ctx) => {
      const missing = ids.filter((id) => r.reviews.filter((x) => x.id === id).length !== 1);
      if (missing.length) ctx.addIssue({ code: "custom", path: ["reviews"], message: `give exactly one review for each of ${missing.join(", ")}` });
    });
}

/* ───────────────────────────────── split ─────────────────────────────── */

const SPLIT_SYSTEM = `A writer has stopped responding. Share its unfinished steps equally among the writers still working: nobody gets more than one step more than anybody else, and every step goes to exactly one writer.
Reply with ONE JSON object: {"assignments":[{"writer":"name","ids":["s1"]}]}`;

function splitSchema(ids: string[], writers: AiProvider[]) {
  return z
    .object({ assignments: z.array(z.object({ writer: z.string().trim().toLowerCase(), ids: z.array(z.string()) })).max(8) })
    .superRefine((r, ctx) => {
      const issue = (message: string) => ctx.addIssue({ code: "custom", path: ["assignments"], message });
      if (r.assignments.some((a) => !writers.includes(a.writer as AiProvider))) return issue(`use only these writers: ${writers.join(", ")}`);
      const given = r.assignments.flatMap((a) => a.ids);
      if (given.length !== ids.length || ids.some((id) => given.filter((g) => g === id).length !== 1)) return issue("give every step to exactly one writer");
      const counts = writers.map((w) => r.assignments.filter((a) => a.writer === w).reduce((n, a) => n + a.ids.length, 0));
      if (Math.max(...counts) - Math.min(...counts) > 1) issue("share them equally");
    });
}

/** Dealt out in turn: counts differ by at most one. */
export function dealEvenly<T>(items: T[], agents: AiProvider[]): Map<AiProvider, T[]> {
  const out = new Map<AiProvider, T[]>(agents.map((a) => [a, []]));
  items.forEach((item, i) => out.get(agents[i % agents.length])!.push(item));
  return out;
}

/** True when every share is within one of every other. */
export const isEven = (shares: Map<AiProvider, unknown[]>) => {
  const counts = [...shares.values()].map((s) => s.length);
  return counts.length === 0 || Math.max(...counts) - Math.min(...counts) <= 1;
};

/* ────────────────────────────────── run ──────────────────────────────── */

/** A writer that failed in a way that means it is down, not that it wrote badly. */
function isDown(err: unknown): boolean {
  if (err instanceof OutOfTime) return true;
  if (err instanceof AiProviderError) return err.code !== "BAD_REQUEST" || err.status === 402;
  if (err instanceof AiUnavailableError) return !err.failures.every((f) => /(BAD_JSON|TRUNCATED|EMPTY)$/.test(f));
  return false;
}

export async function runEngine<K extends string, T>(deps: EngineDeps, task: EngineTask<K, T>): Promise<EngineResult<K, T>> {
  const { client } = deps;
  const now = deps.now ?? Date.now;
  const timing = { ...ENGINE_TIMING, ...deps.timing };
  const deadline = now() + timing.budgetMs;
  const log = (line: string) => {
    deps.log?.(`[engine] feature=${task.feature} ${line}`);
    recordEvent(line);
  };
  const notes: string[] = [];

  async function gate() {
    if (deps.allow && !(await deps.allow())) throw new EngineFailure("budget", "Today’s AI allowance is used up. Please try again tomorrow.");
    if (now() >= deadline) throw new EngineFailure("out_of_time", "The AI took too long. Please try again.");
  }
  const left = (cap: number) => Math.max(1, Math.min(cap, deadline - now()));

  /* 1. Plan. */
  await gate();
  let planned: JsonResult<{ steps: EngineStep<K>[] }>;
  try {
    planned = await within(
      inStep("plan", () =>
        client.generateJson({
          role: task.roles.planner,
          system: `${task.plan.system}\nStep kinds you may use: ${task.kinds.join(", ")}. The plan must include: ${task.required.join(", ")}.\n${PLAN_RULES}`,
          prompt: task.plan.prompt,
          schema: planSchema(task.kinds, task.required) as unknown as z.ZodType<{ steps: EngineStep<K>[] }>,
          timeoutMs: timing.planMs,
        }),
      ),
      left(timing.planMs * 2),
    );
  } catch (err) {
    if (err instanceof OutOfTime || err instanceof AiUnavailableError) {
      log("plan=failed");
      throw new EngineFailure("ai_down", "The AI planner couldn’t be reached. Please try again in a minute.");
    }
    throw err;
  }
  const plan = withRequiredOrder(task.fixedOrder ? planned.data.steps.map((s) => ({ ...s, dependsOn: [] })) : planned.data.steps, task.mustFollow);
  log(`plan=${planned.provider} steps=${plan.map((s) => `${s.id}:${s.kind}${s.dependsOn.length ? `<${s.dependsOn.join("+")}` : ""}`).join(",")}`);

  /* 2. Writers, dealt the steps evenly. */
  let healthy: AiProvider[] = [...client.available(WRITER_AGENTS, task.roles.worker)];
  if (!healthy.length && client.hasKey("gemini")) healthy = ["gemini"];
  if (!healthy.length) throw new EngineFailure("ai_down", "No AI writer is available right now. Please try again in a minute.");
  const owner = new Map<string, AiProvider>();
  for (const [agent, steps] of dealEvenly(plan, healthy)) for (const s of steps) owner.set(s.id, agent);

  const done = new Map<string, StepResult<K, T>>();
  const tried = new Map<string, AiProvider[]>(plan.map((s) => [s.id, []]));
  const attempts = new Map<string, number>(plan.map((s) => [s.id, 0]));
  let reviewer: AiProvider | null = null;

  /** The split in progress, if any: a step whose writer died waits for it rather than guessing. */
  let splitting: Promise<void> = Promise.resolve();

  /** Marks a writer down and splits its unfinished steps equally among the rest. */
  async function down(agent: AiProvider) {
    if (!healthy.includes(agent)) return splitting;
    healthy = healthy.filter((a) => a !== agent);
    splitting = share(agent);
    return splitting;
  }

  async function share(agent: AiProvider) {
    const orphans = plan.filter((s) => !done.has(s.id) && owner.get(s.id) === agent);
    if (!healthy.length) {
      log(`down=${agent} healthy=none`);
      throw new EngineFailure("ai_down", "Every AI writer stopped responding. Please try again in a minute.");
    }
    if (!orphans.length) return log(`down=${agent} orphans=0`);
    let shares: Map<AiProvider, EngineStep<K>[]> | null = null;
    let by = "code";
    if (healthy.length > 1 && orphans.length > 1) {
      try {
        await gate();
        const ids = orphans.map((s) => s.id);
        const result = await within(
          inStep("split", () =>
            client.generateJson({
              role: task.roles.planner,
              system: SPLIT_SYSTEM,
              prompt: `Writers still working: ${healthy.join(", ")}\nUnfinished steps: ${ids.join(", ")}`,
              schema: splitSchema(ids, healthy),
              prefer: "gemini",
              pinned: true,
              timeoutMs: timing.planMs,
            }),
          ),
          left(timing.planMs),
        );
        const split = new Map<AiProvider, EngineStep<K>[]>(healthy.map((a) => [a, []]));
        for (const a of result.data.assignments) split.get(a.writer as AiProvider)!.push(...a.ids.map((id) => orphans.find((s) => s.id === id)!));
        if (isEven(split)) {
          shares = split;
          by = result.provider;
        }
      } catch (err) {
        if (err instanceof EngineFailure) throw err;
        // Code splits them instead.
      }
    }
    shares ??= dealEvenly(orphans, healthy);
    for (const [agent2, steps] of shares) for (const s of steps) owner.set(s.id, agent2);
    log(`down=${agent} reassigned=${[...shares].map(([a, s]) => `${a}:${s.map((x) => x.id).join("+") || "-"}`).join(",")} by=${by}`);
    const took = [...shares].filter(([, s]) => s.length).map(([a]) => NAMES[a] ?? a);
    notes.push(`${NAMES[agent] ?? agent} stopped responding, so its unfinished ${orphans.length === 1 ? "step went" : "steps were shared out"} to ${took.join(" and ")}.`);
  }

  /** One worker job for one step on its current writer. Handles a writer going down mid-job. */
  async function write(step: EngineStep<K>, redo: { output: T; problem: string } | null): Promise<{ output: T; agent: AiProvider; model: string }> {
    for (;;) {
      await gate();
      await splitting;
      const agent = owner.get(step.id)!;
      if (!healthy.includes(agent)) {
        // Its writer went down and the split didn't cover it (it was already being written): the least busy healthy writer takes it.
        if (!healthy.length) throw new EngineFailure("ai_down", "Every AI writer stopped responding. Please try again in a minute.");
        const load = (a: AiProvider) => plan.filter((s) => !done.has(s.id) && owner.get(s.id) === a).length;
        owner.set(step.id, [...healthy].sort((a, b) => load(a) - load(b))[0]);
        continue;
      }
      const inputs = step.dependsOn.map((id) => ({ step: done.get(id)!.step, output: done.get(id)!.output, agent: done.get(id)!.agent }));
      const spec = task.work(step, inputs, redo, agent);
      attempts.set(step.id, attempts.get(step.id)! + 1);
      if (!tried.get(step.id)!.includes(agent)) tried.get(step.id)!.push(agent);
      try {
        const result = await within(
          inStep(step.id, () =>
            client.generateJson({ role: task.roles.worker, system: spec.system, prompt: spec.prompt, schema: spec.schema, prefer: agent, pinned: true, timeoutMs: timing.heartbeatMs }),
          ),
          left(timing.heartbeatMs + Math.min(2_000, timing.heartbeatMs)),
        );
        return { output: result.data, agent: result.provider, model: result.model };
      } catch (err) {
        if (err instanceof EngineFailure) throw err;
        if (!(err instanceof AiUnavailableError) && !(err instanceof OutOfTime)) throw err;
        if (isDown(err)) {
          log(`step=${step.id} agent=${agent} outcome=${err instanceof OutOfTime ? "missed_heartbeat" : "down"}`);
          await down(agent);
          continue;
        }
        // It answered, but never with output that passed the checks: one other writer gets a go.
        const other = tried.get(step.id)!.length < 2 ? healthy.find((a) => !tried.get(step.id)!.includes(a)) : undefined;
        if (!other) {
          log(`step=${step.id} escalated=unusable_output`);
          throw new EngineFailure("escalated", "The AI couldn’t write this well enough. Please try again.", step.id);
        }
        log(`step=${step.id} reassign=${agent}->${other} why=unusable_output`);
        owner.set(step.id, other);
      }
    }
  }

  async function review(items: { step: EngineStep<K>; output: T }[]) {
    await gate();
    const ids = items.map((i) => i.step.id);
    try {
      const result = await within(
        inStep(`review:${ids.join("+")}`, () =>
          client.generateJson({
            role: task.roles.reviewer,
            system: `${task.review.system}\n${REVIEW_RULES}`,
            prompt: `${task.review.context}\n${items.map((i) => `<output id="${i.step.id}" kind="${i.step.kind}">\n${task.review.show(i.step, i.output)}\n</output>`).join("\n")}`,
            schema: reviewSchema(ids),
            timeoutMs: timing.reviewMs,
          }),
        ),
        left(timing.reviewMs * 2),
      );
      reviewer = result.provider;
      return items.map((i) => {
        const r = result.data.reviews.find((x) => x.id === i.step.id)!;
        const pass = r.ok && r.score >= PASS_SCORE;
        recordScore(i.step.id, r.score, pass, result.provider);
        return { ...i, score: r.score, pass, problem: r.problem || (pass ? "" : "not good enough") };
      });
    } catch (err) {
      if (err instanceof OutOfTime || err instanceof AiUnavailableError) {
        log("review=failed");
        throw new EngineFailure("ai_down", "The AI reviewer couldn’t be reached, so nothing unchecked is shown. Please try again in a minute.");
      }
      throw err;
    }
  }

  interface Written {
    step: EngineStep<K>;
    output: T;
    agent: AiProvider;
    model: string;
    round: number;
  }

  /** Writes, reviews and rewrites one wave of steps until each passes or is escalated. */
  async function runWave(wave: EngineStep<K>[]) {
    let pending: Written[] = await Promise.all(wave.map(async (step) => ({ step, ...(await write(step, null)), round: 0 })));
    while (pending.length) {
      const verdicts = await review(pending.map((p) => ({ step: p.step, output: p.output })));
      const refused: { p: Written; problem: string }[] = [];
      for (const v of verdicts) {
        const p = pending.find((x) => x.step.id === v.step.id)!;
        if (v.pass) {
          done.set(p.step.id, { step: p.step, output: p.output, agent: p.agent, model: p.model, score: v.score, problem: v.problem, attempts: attempts.get(p.step.id)!, agents: [...tried.get(p.step.id)!] });
          deps.onAccept?.({ step: p.step, output: p.output, agent: p.agent });
          continue;
        }
        log(`step=${p.step.id} refused score=${v.score} round=${p.round}`);
        if (p.round >= STEP_RETRIES) {
          // Two rewrites didn't do it: another writer, once. Then it is escalated.
          const other = healthy.find((a) => !tried.get(p.step.id)!.includes(a));
          if (p.round > STEP_RETRIES || !other) {
            log(`step=${p.step.id} escalated=refused`);
            throw new EngineFailure("escalated", "The AI’s draft didn’t pass review after several tries, so it isn’t shown. Please try again.", p.step.id);
          }
          log(`step=${p.step.id} reassign=${p.agent}->${other} why=refused`);
          owner.set(p.step.id, other);
        }
        refused.push({ p, problem: v.problem });
      }
      if (refused.length) notes.push("The reviewer sent work back to be written again before showing it to you.");
      pending = await Promise.all(refused.map(async ({ p, problem }) => ({ step: p.step, ...(await write(p.step, { output: p.output, problem })), round: p.round + 1 })));
    }
  }

  /* 3. Waves in dependency order; independent steps side by side. */
  while (done.size < plan.length) {
    const wave = plan.filter((s) => !done.has(s.id) && s.dependsOn.every((d) => done.has(d)));
    if (!wave.length) throw new EngineFailure("escalated", "The plan couldn’t be finished. Please try again.");
    log(`wave=${wave.map((s) => `${s.id}@${owner.get(s.id)}`).join(",")}`);
    await runWave(wave);
  }

  return { plan, planner: planned.provider, reviewer: reviewer!, steps: plan.map((s) => done.get(s.id)!), notes: [...new Set(notes)] };
}

export function engineLabel(result: Pick<EngineResult<string, unknown>, "planner" | "reviewer" | "steps">): string {
  const writers = [...new Set(result.steps.map((s) => s.agent))].map((a) => NAMES[a] ?? a);
  const list = writers.length > 1 ? `${writers.slice(0, -1).join(", ")} and ${writers.at(-1)}` : writers[0];
  const lowest = Math.min(...result.steps.map((s) => s.score));
  return `AI generated · planned by ${NAMES[result.planner]}, written by ${list}, checked by ${NAMES[result.reviewer]} (lowest score ${lowest} of 5)`;
}
