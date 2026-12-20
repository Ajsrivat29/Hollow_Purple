/**
 * The AI audit log: one line per feature run, saying which models did the work.
 *
 * Every HTTP call the AI client makes is reported here (lib/server/sites/runtime.ts
 * passes the client's log events in). A run started with `audited()` collects the
 * calls made while it is going, through AsyncLocalStorage, so two owners' runs
 * at the same time never mix. Each call is filed as plan, work or review by its
 * role, and carries the step it served, the provider's host, the model, tokens and
 * time. Reviewer scores and engine events (a step handed to another writer, say)
 * are added by the code that saw them.
 *
 * Content-free by design: no prompts, replies, notes, messages, names or keys.
 * Only ids, model names, numbers and fixed words. Written as JSON lines, one file
 * per day, under the data folder's state/ai-audit, which is never committed.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { appendFile, mkdir, readdir, readFile } from "node:fs/promises";
import path from "node:path";

import type { AiLogEvent } from "./providers.ts";

export type AuditStage = "plan" | "work" | "review" | "split" | "check";

export interface AuditCall {
  at: number;
  stage: AuditStage;
  role: string;
  /** The engine step this call served, when there was one. */
  step?: string;
  provider: string;
  model: string;
  host: string;
  /** With several keys for a provider: which one, counting from 1. */
  key?: number;
  ms: number;
  ok: boolean;
  attempt: number;
  error?: string;
  /** The provider answered, but our checks refused the reply: which check, never the words. */
  refused?: string;
  tokensIn?: number;
  tokensOut?: number;
}

export interface AuditScore {
  step: string;
  score: number;
  ok: boolean;
  /** Which model judged it. */
  reviewer: string;
}

export type AuditOutcome = "ai" | "rules" | "question" | "error";

export interface AuditRun {
  id: string;
  feature: string;
  businessId: string;
  startedAt: number;
  ms: number;
  outcome: AuditOutcome;
  /** Why the run ended in an error or without AI, in fixed words. */
  reason?: string;
  calls: AuditCall[];
  scores: AuditScore[];
  /** Fixed-word engine events: "reassign s2 groq->nvidia", "retry s1 score=2". */
  events: string[];
}

interface Live {
  run: AuditRun;
  step?: string;
}

const current = new AsyncLocalStorage<Live>();

/** Which part of a run a role belongs to. */
export function stageOf(role: string): AuditStage {
  if (role.startsWith("healthcheck")) return "check";
  if (role.endsWith("-split")) return "split";
  if (role === "planner" || role.endsWith("-planner")) return "plan";
  if (role === "critic" || role.endsWith("-reviewer")) return "review";
  return "work";
}

export interface AuditSink {
  write(run: AuditRun): Promise<void>;
  /** The most recent runs first, from the last `days` days. */
  recent(options?: { limit?: number; feature?: string; businessId?: string; days?: number }): Promise<AuditRun[]>;
}

const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);

/** Day files under `dir`. Appends are small single writes, so lines don't interleave. */
export function createAuditSink(dir: string): AuditSink {
  let ready: Promise<unknown> | null = null;
  return {
    async write(run) {
      ready ??= mkdir(dir, { recursive: true });
      await ready;
      await appendFile(path.join(dir, `${dayOf(run.startedAt)}.jsonl`), `${JSON.stringify(run)}\n`, "utf8");
    },
    async recent({ limit = 50, feature, businessId, days = 7 } = {}) {
      let names: string[];
      try {
        names = (await readdir(dir)).filter((n) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(n));
      } catch {
        return [];
      }
      const out: AuditRun[] = [];
      for (const name of names.sort().reverse().slice(0, days)) {
        const lines = (await readFile(path.join(dir, name), "utf8")).split("\n").filter(Boolean).reverse();
        for (const line of lines) {
          let run: AuditRun;
          try {
            run = JSON.parse(line) as AuditRun;
          } catch {
            continue;
          }
          if ((feature && run.feature !== feature) || (businessId && run.businessId !== businessId)) continue;
          out.push(run);
          if (out.length >= limit) return out;
        }
      }
      return out;
    },
  };
}

/** A sink that keeps runs in memory, for tests. */
export function memoryAuditSink(): AuditSink & { runs: AuditRun[] } {
  const runs: AuditRun[] = [];
  return {
    runs,
    async write(run) {
      runs.push(run);
    },
    async recent({ limit = 50, feature, businessId } = {}) {
      return runs
        .filter((r) => (!feature || r.feature === feature) && (!businessId || r.businessId === businessId))
        .reverse()
        .slice(0, limit);
    },
  };
}

const G = globalThis as unknown as { __essexAuditSink?: AuditSink | null };

/** Where finished runs go. The runtime sets the data folder's; tests set their own. */
export function setAuditSink(sink: AuditSink | null) {
  G.__essexAuditSink = sink;
}
export const auditSink = () => G.__essexAuditSink ?? null;

/**
 * Runs `fn` as one audited feature run. Calls the AI client makes meanwhile are
 * collected; when it ends the run is written, with the outcome `outcomeOf` reads
 * from the result, or "error" if it threw.
 */
export async function audited<T>(
  info: { feature: string; businessId: string },
  fn: (run: { id: string }) => Promise<T>,
  outcomeOf: (result: T) => { outcome: AuditOutcome; reason?: string } = () => ({ outcome: "ai" }),
): Promise<T> {
  const run: AuditRun = { id: randomBytes(6).toString("hex"), feature: info.feature, businessId: info.businessId, startedAt: Date.now(), ms: 0, outcome: "ai", calls: [], scores: [], events: [] };
  const finish = async (outcome: AuditOutcome, reason?: string) => {
    run.ms = Date.now() - run.startedAt;
    run.outcome = outcome;
    if (reason) run.reason = reason.slice(0, 120);
    try {
      await auditSink()?.write(run);
    } catch {
      // The audit log never stops an owner's work.
    }
  };
  try {
    const result = await current.run({ run }, () => fn({ id: run.id }));
    const { outcome, reason } = outcomeOf(result);
    await finish(outcome, reason);
    return result;
  } catch (err) {
    const code = (err as { code?: unknown; reason?: unknown })?.reason ?? (err as { code?: unknown })?.code;
    await finish("error", typeof code === "string" ? code : (err as Error)?.name || "error");
    throw err;
  }
}

/** Marks the calls `fn` makes as serving one step. */
export function inStep<T>(step: string, fn: () => Promise<T>): Promise<T> {
  const live = current.getStore();
  return live ? current.run({ run: live.run, step }, fn) : fn();
}

/** The client's log hook: files one HTTP call under the run in progress, if any. */
export function recordCall(e: AiLogEvent) {
  const live = current.getStore();
  if (!live) return;
  if (e.error === "BAD_JSON") {
    // Not a new request: the answer just logged was refused by our checks.
    const answered = live.run.calls.findLast((c) => c.role === e.role && c.provider === e.provider && c.ok && !c.refused);
    if (answered) {
      answered.refused = e.why ?? "did not fit the schema";
      return;
    }
  }
  live.run.calls.push({
    at: Date.now(),
    stage: stageOf(e.role),
    role: e.role,
    ...(live.step ? { step: live.step } : {}),
    provider: e.provider,
    model: e.model,
    host: e.host,
    ...(e.key !== undefined ? { key: e.key } : {}),
    ms: e.ms,
    ok: e.ok,
    attempt: e.attempt,
    ...(e.error ? { error: e.error } : {}),
    ...(e.tokensIn !== undefined ? { tokensIn: e.tokensIn } : {}),
    ...(e.tokensOut !== undefined ? { tokensOut: e.tokensOut } : {}),
  });
}

export function recordScore(step: string, score: number, ok: boolean, reviewer: string) {
  current.getStore()?.run.scores.push({ step, score, ok, reviewer });
}

/** A fixed-word event. Never pass anything an owner or a customer wrote. */
export function recordEvent(text: string) {
  current.getStore()?.run.events.push(text.slice(0, 160));
}

/** What a run proves: at least one plan, work and review call that a provider answered. */
export function provesLiveAi(run: AuditRun): { plan: number; work: number; review: number; ok: boolean } {
  const answered = (stage: AuditStage) => run.calls.filter((c) => c.stage === stage && c.ok).length;
  const plan = answered("plan");
  const work = answered("work");
  const review = answered("review");
  return { plan, work, review, ok: plan >= 1 && work >= 1 && review >= 1 };
}
