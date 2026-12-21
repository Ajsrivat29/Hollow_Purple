/**
 * "What customers keep saying": everything /api/themes does.
 *
 * The business comes only from the owner gate (the account session). A request
 * naming another business gets "not found" and is logged, as everywhere else.
 * Reading never calls a model; nothing is ever posted, replied to or sent.
 *
 * A model only tags reviews and words one suggestion (task.ts). Which reviews
 * count, every number, the ranking and the choice of what to fix are worked out
 * here and in count.ts.
 *
 * Tags are kept per review, in the business's own folder, so each review is read
 * once; a new or edited one has a new fingerprint and is read again.
 *
 * AI policy, as for the owner assistants: with keys set, a run that fails shows
 * an honest error and Try again, never fixed text. Batches already reviewed are
 * kept. With no keys at all, fixed keyword rules, labelled as such.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { createHash } from "node:crypto";
import { z } from "zod";

import { accept, createOwnerGate, notFound, notSignedIn, type GateCaller, type Input, type OwnerContext } from "../account/gate.ts";
import { isRegisteredTo } from "../account/ownership.ts";
import type { AccountSessions } from "../account/session.ts";
import { audited } from "../ai/audit.ts";
import { EngineFailure, engineLabel, runEngine, type EngineDeps } from "../ai/engine.ts";
import type { AiClient } from "../ai/providers.ts";
import type { AnalyticsService } from "../analytics/service.ts";
import type { AnalyticsStore } from "../analytics/store.ts";
import { HttpError } from "../sites/http.ts";
import { POLICIES, type Limiter } from "../sites/limits.ts";
import type { SiteStore } from "../sites/store.ts";
import { noQuerySchema } from "../../analytics/types.ts";
import { refreshSchema, SENTIMENTS, themesFor, type ThemesState, type ThemesView, type ThemeView } from "../../themes/types.ts";
import { bothSides, rank, type Tag, type Tagged } from "./count.ts";
import { writtenReviews, type Review } from "./reviews.ts";
import { fixByRules, tagByRules } from "./rules.ts";
import { fixTask, tagTask } from "./task.ts";

export interface ThemesDeps {
  store: SiteStore;
  analytics: AnalyticsStore;
  /** The analytics service's rows for a business. */
  numbers: Pick<AnalyticsService, "snapshot">;
  sessions: AccountSessions;
  limiter: Limiter;
  /** Null when no AI key is set up. */
  ai: () => AiClient | null;
  now?: () => number;
  /** Engine time limits, for tests. */
  timing?: EngineDeps["timing"];
  log?: (line: string) => void;
}

const RULES_LABEL = "Sorted by fixed keyword rules (no AI keys are set up on this server)";
const RETRY_AFTER_MS = 60 * 60 * 1000;
/** Reading a hundred reviews is more work than the engine's other jobs. */
const TIMING = { budgetMs: 150_000, heartbeatMs: 35_000, reviewMs: 35_000 };

const storedSchema = z.object({
  v: z.literal(1),
  /** The kind of business the tags were made for: another kind has other themes. */
  group: z.string().nullable(),
  tags: z.record(z.string(), z.array(z.object({ theme: z.string(), sentiment: z.enum(SENTIMENTS), quote: z.string(), disputed: z.boolean().optional() }))),
  last: z.object({ at: z.string(), label: z.string(), notes: z.array(z.string()), runId: z.string().nullable() }).nullable(),
  fix: z.object({ basis: z.string(), suggestion: z.string() }).nullable(),
  /** Why the last try didn't finish, and for which work, so it isn't retried by itself straight away. */
  error: z.object({ message: z.string(), at: z.number(), key: z.string() }).nullable(),
});
type Stored = z.infer<typeof storedSchema>;

const hash = (parts: string[]) => createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 20);
/** What a suggestion was written from. It is written again only when this changes. */
const basisOf = (top: ThemeView) => hash([top.theme, ...top.reviews.slice(0, 12).map((r) => r.id)]);

const statementOf = (top: ThemeView) => `${top.count} of ${top.total} reviews mention ${top.label.toLowerCase()} as a complaint`;

export function createThemesService(deps: ThemesDeps) {
  const { store, analytics, sessions, limiter } = deps;
  const now = deps.now ?? Date.now;
  const running = new Map<string, Promise<ThemesState>>();
  const { audit, resolve, scoped } = createOwnerGate({ area: "themes", store, sessions, limiter, ipPolicy: POLICIES.themesIp, log: deps.log });
  const who = (context: OwnerContext) => context.session.contactHash.slice(0, 12);

  /** The business's reviews and what has been read from them. Opening it removes anything held for an earlier claimant. */
  async function load(context: OwnerContext) {
    const snap = await deps.numbers.snapshot(context);
    const tenant = analytics.tenant(context.record.businessId);
    const group = snap.profile.group;
    const { reviews, ratingOnly } = writtenReviews(snap.sources.reviews.rows);
    const parsed = storedSchema.safeParse(await tenant.themes());
    const stored: Stored = parsed.success && parsed.data.group === group ? parsed.data : { v: 1, group, tags: {}, last: null, fix: null, error: null };
    return { name: snap.name, kind: snap.dashboard.business.group || "local business", group, reviews, ratingOnly, tenant, stored };
  }
  type Loaded = Awaited<ReturnType<typeof load>>;

  const taggedOf = (reviews: Review[], tags: (review: Review) => Tag[] | undefined): Tagged[] =>
    reviews.flatMap((review) => {
      const found = tags(review);
      return found ? [{ review, tags: found }] : [];
    });

  /** What is left to do with AI: reviews not read, and whether the suggestion is out of date. */
  function work(data: Loaded) {
    const pending = data.reviews.filter((r) => !Object.hasOwn(data.stored.tags, r.id));
    const tagged = taggedOf(data.reviews, (r) => data.stored.tags[r.id]);
    const top = rank(tagged, "complaint")[0] ?? null;
    const basis = top ? basisOf(top) : null;
    const needsFix = Boolean(basis && data.stored.fix?.basis !== basis);
    const key = hash([...pending.map((r) => r.id).sort(), needsFix ? basis! : ""]);
    return { pending, tagged, top, basis, needsFix, key, any: pending.length > 0 || needsFix };
  }

  function viewOf(tagged: Tagged[], ratingOnly: number, meta: Pick<ThemesView, "mode" | "label" | "notes" | "updatedAt" | "runId">, suggestion: (top: ThemeView) => string | null): ThemesView {
    const { praise, complaints } = bothSides(rank(tagged, "praise"), rank(tagged, "complaint"));
    const top = complaints[0];
    return {
      ...meta,
      basis: tagged.length,
      ratingOnly,
      praise,
      complaints,
      fix: top ? { theme: top.theme, label: top.label, statement: statementOf(top), suggestion: suggestion(top) } : null,
    };
  }

  function stateOf(data: Loaded): ThemesState {
    const configured = deps.ai() !== null;
    const base = { business: data.name, aiConfigured: configured, hasReviews: data.reviews.length > 0 };
    if (!configured) {
      const tagged = taggedOf(data.reviews, (r) => tagByRules(r, data.group));
      const result = data.reviews.length
        ? viewOf(tagged, data.ratingOnly, { mode: "rules", label: RULES_LABEL, notes: [], updatedAt: new Date(now()).toISOString(), runId: null }, (top) => fixByRules(top.theme))
        : null;
      return { ...base, pending: 0, auto: false, error: null, result };
    }
    const left = work(data);
    const failed = data.stored.error?.key === left.key ? data.stored.error : null;
    const last = data.stored.last;
    const result =
      data.reviews.length && left.tagged.length && last
        ? viewOf(left.tagged, data.ratingOnly, { mode: "ai", label: last.label, notes: last.notes, updatedAt: last.at, runId: last.runId }, (top) =>
            data.stored.fix?.basis === basisOf(top) ? data.stored.fix.suggestion : null,
          )
        : null;
    return {
      ...base,
      pending: left.pending.length,
      auto: data.reviews.length > 0 && left.any && !(failed && now() - failed.at < RETRY_AFTER_MS),
      error: left.any ? (failed?.message ?? null) : null,
      result,
    };
  }

  async function aiFor(businessId: string, client: AiClient): Promise<AiClient> {
    const ok =
      (await limiter.checkAsync(`themes:ai:${businessId}`, POLICIES.themesAiBusiness)).ok &&
      (await limiter.checkAsync("themes:ai:all", POLICIES.themesAiGlobal)).ok;
    if (!ok) throw new HttpError(429, "RATE_LIMITED", "You’ve used the AI allowance for now. Please try again in an hour.");
    return client;
  }

  /** A model run takes a while, long enough for the business to change hands. Asked again before anything is saved. */
  async function stillTheirs(context: OwnerContext, token: string | null | undefined, caller: GateCaller) {
    const session = await sessions.get(token);
    const record = await store.get(context.record.businessId);
    if (!session || session.contactHash !== context.session.contactHash) {
      audit("denied", who(context), caller, "reason=session_ended_during_run");
      throw notSignedIn();
    }
    if (!record || !isRegisteredTo(record, session.contactHash)) {
      audit("denied", who(context), caller, "reason=ownership_changed_during_run");
      throw notFound();
    }
  }

  const engine = (client: AiClient, onAccept?: EngineDeps["onAccept"]): EngineDeps => ({
    client,
    now,
    timing: { ...TIMING, ...deps.timing },
    log: deps.log,
    allow: async () => (await limiter.checkAsync("ai:jobs:all", POLICIES.aiJobsDaily)).ok,
    onAccept,
  });

  async function refresh(context: OwnerContext, token: string | null | undefined, caller: GateCaller): Promise<ThemesState> {
    const businessId = context.record.businessId;
    const configured = deps.ai();
    const data = await load(context);
    const first = work(data);
    if (!configured || !data.reviews.length || !first.any) return stateOf(data);
    const client = await aiFor(businessId, configured);

    // Only reviews still there are kept, so deleted ones don't linger.
    const tags: Stored["tags"] = Object.fromEntries(data.reviews.flatMap((r) => (data.stored.tags[r.id] ? [[r.id, data.stored.tags[r.id]]] : [])));
    let last = data.stored.last;
    let fix = data.stored.fix;
    const save = async (error: Stored["error"]) => {
      await stillTheirs(context, token, caller);
      await analytics.claim(businessId, context.record.claimedBy!.contactHash);
      await data.tenant.saveThemes({ v: 1, group: data.group, tags, last, fix, error } satisfies Stored);
    };
    const stamp = (label: string, notes: string[], runId: string) => ({ at: new Date(now()).toISOString(), label, notes, runId });

    try {
      if (first.pending.length) {
        const job = tagTask({ kind: data.kind, themes: themesFor(data.group), reviews: first.pending });
        const accepted: { step: { kind: string }; output: never }[] = [];
        await audited({ feature: "themes-tags", businessId }, async ({ id }) => {
          try {
            const run = await runEngine(engine(client, (s) => accepted.push(s as never)), job.task);
            const read = job.result(run);
            for (const [reviewId, found] of read.tags) tags[reviewId] = found;
            const notes = [...run.notes];
            if (read.dropped) notes.push(`${read.dropped} ${read.dropped === 1 ? "tag was" : "tags were"} thrown away because the quote wasn’t in the review.`);
            notes.push(
              read.checked
                ? `A second writer re-read ${read.checked} ${read.checked === 1 ? "review" : "reviews"}; ${read.disputed ? `it disagreed on ${read.disputed} ${read.disputed === 1 ? "tag" : "tags"}, marked below.` : "it agreed with the tags."}`
                : "No second writer was free to spot-check this reading.",
            );
            last = stamp(engineLabel(run), notes, id);
          } catch (err) {
            // Batches that passed review are kept, so they aren't paid for twice.
            const kept = job.tagsOf(accepted);
            for (const [reviewId, found] of kept) tags[reviewId] = found;
            if (kept.size) last = stamp("AI generated · checked by the reviewer", ["The last reading didn’t finish, so only some reviews are counted."], id);
            throw err;
          }
        });
      }

      const top = rank(taggedOf(data.reviews, (r) => tags[r.id]), "complaint")[0];
      if (top && fix?.basis !== basisOf(top)) {
        const linked = taggedOf(data.reviews, (r) => tags[r.id]).filter((t) => top.reviews.some((r) => r.id === t.review.id));
        await audited({ feature: "themes-fix", businessId }, async ({ id }) => {
          const run = await runEngine(engine(client), fixTask({ kind: data.kind, theme: top.theme, linked }));
          fix = { basis: basisOf(top), suggestion: run.steps[0].output.suggestion };
          last = last ? { ...last, at: new Date(now()).toISOString() } : stamp(engineLabel(run), run.notes, id);
        });
      }
      await save(null);
    } catch (err) {
      if (!(err instanceof EngineFailure)) throw err;
      audit("ai_failed", who(context), caller, `business=${businessId} reason=${err.reason}${err.step ? ` step=${err.step}` : ""}`);
      const failed: Loaded = { ...data, stored: { ...data.stored, tags, last, fix } };
      await save({ message: err.message, at: now(), key: work(failed).key });
      throw new HttpError(err.reason === "budget" ? 429 : 503, err.reason === "budget" ? "RATE_LIMITED" : "AI_UNAVAILABLE", err.message);
    }
    audit("themes_written", who(context), caller, `business=${businessId} reviews=${data.reviews.length} read=${first.pending.length}`);
    return stateOf(await load(context));
  }

  return {
    /** What to show: counted from the stored tags. Never calls a model. */
    async state(token: string | null | undefined, caller: GateCaller, query: Input = {}): Promise<ThemesState> {
      const context = await resolve(token, caller, "view", "themesRead");
      await accept(noQuerySchema, await scoped(context, caller, query));
      return stateOf(await load(context));
    },

    /** Reads any new or edited reviews and rewrites the suggestion if it is out of date. */
    async act(token: string | null | undefined, caller: GateCaller, input: Input): Promise<ThemesState> {
      const context = await resolve(token, caller, "refresh", "themesWrite");
      await accept(refreshSchema, await scoped(context, caller, input));
      const id = context.record.businessId;
      // One run at a time per business, so a double tap or two tabs don't spend the allowance twice.
      const pending = running.get(id);
      if (pending) return pending;
      const next = refresh(context, token, caller).finally(() => running.delete(id));
      running.set(id, next);
      return next;
    },
  };
}

export type ThemesService = ReturnType<typeof createThemesService>;
