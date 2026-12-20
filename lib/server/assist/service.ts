/**
 * Owner assistants: Monday Brief, Quiet-Hour Fill, Neighbor Swap and the
 * Proof-it-worked report. Everything the /api/assist routes do.
 *
 * The business comes only from the owner gate (the account session). A request
 * naming another business gets "not found" and is logged, as everywhere else.
 *
 * AI policy, the same for all four:
 *   - AI keys set: the engine (../ai/engine.ts) plans, writes and reviews. If it
 *     can't produce reviewed output, the owner gets an honest error and a Try
 *     again button. Fixed text is never shown in its place.
 *   - No AI keys at all: a plain version from fixed rules, labelled as such, so
 *     the app still works for people running it without keys.
 *
 * Nothing is sent or published by any of them. Quiet-Hour Fill's offer goes on
 * the listing only when the owner approves it, and can be taken off again.
 *
 * Every run is written to the AI audit log (../ai/audit.ts).
 */
import { accept, createOwnerGate, notFound, notSignedIn, type GateCaller, type Input, type OwnerContext } from "../account/gate.ts";
import { awaitsReview, isRegisteredTo } from "../account/ownership.ts";
import type { AccountService } from "../account/service.ts";
import type { AccountSessions } from "../account/session.ts";
import { audited } from "../ai/audit.ts";
import { EngineFailure, engineLabel, runEngine, type EngineResult, type EngineTask } from "../ai/engine.ts";
import type { AiClient } from "../ai/providers.ts";
import type { AnalyticsService } from "../analytics/service.ts";
import type { AnalyticsStore } from "../analytics/store.ts";
import { addDays, shortDay, todayIn, weekdayOf } from "../analytics/time.ts";
import { HttpError } from "../sites/http.ts";
import { POLICIES, type Limiter } from "../sites/limits.ts";
import type { SiteStore } from "../sites/store.ts";
import {
  ASSIST_FEATURES,
  approveSchema,
  assistActionSchema,
  runSchema,
  type AssistFeature,
  type AssistMeta,
  type AssistState,
  type AssistView,
  type QuietView,
} from "../../assist/types.ts";
import { noQuerySchema } from "../../analytics/types.ts";
import { briefByRules, briefTask, briefView } from "./brief.ts";
import { proofByRules, proofNumbers, proofTask, proofView } from "./proof.ts";
import { quietByRules, quietTask, quietView } from "./quiet.ts";
import { pickCandidates, swapByRules, swapTask, swapView, type Listing } from "./swap.ts";

export interface AssistDeps {
  store: SiteStore;
  analytics: AnalyticsStore;
  /** The analytics service's numbers for a business, built from its stored rows. */
  numbers: Pick<AnalyticsService, "snapshot">;
  sessions: AccountSessions;
  account: Pick<AccountService, "savePromotion" | "removePromotion">;
  limiter: Limiter;
  /** Null when no AI key is set up. */
  ai: () => AiClient | null;
  /** The public directory: this business's own listing, and every listing in Essex County. Never anything private. */
  directory: (businessId: string) => Promise<{ me: Listing | null; all: Listing[] }>;
  claimReview?: boolean;
  now?: () => number;
  /** Engine time limits, for tests. */
  timing?: Parameters<typeof runEngine>[0]["timing"];
  log?: (line: string) => void;
}

const QUIET_DAYS = 28;
const RULES_LABEL = "Written by fixed rules (no AI keys are set up on this server)";

/** What one feature needs before it can run: whether there is the data, and how to write it each way. */
interface Prepared {
  ready: boolean;
  why: string | null;
  task?: EngineTask<string, unknown>;
  build?: (result: EngineResult<string, unknown>, meta: AssistMeta) => AssistView[AssistFeature];
  rules?: (meta: AssistMeta) => AssistView[AssistFeature];
}

export function createAssistService(deps: AssistDeps) {
  const { store, analytics, sessions, limiter } = deps;
  const now = deps.now ?? Date.now;
  const running = new Map<string, Promise<unknown>>();
  const { audit, resolve, scoped } = createOwnerGate({ area: "assist", store, sessions, limiter, ipPolicy: POLICIES.assistIp, log: deps.log });
  const who = (context: OwnerContext) => context.session.contactHash.slice(0, 12);

  /** Opens the business's own folder first: anything held for an earlier claimant is removed before reading. */
  async function folder(context: OwnerContext) {
    await analytics.claim(context.record.businessId, context.record.claimedBy!.contactHash);
    return analytics.tenant(context.record.businessId);
  }

  async function saved<F extends AssistFeature>(context: OwnerContext, feature: F): Promise<AssistView[F] | null> {
    const value = (await (await folder(context)).assist(feature)) as AssistView[F] | Record<string, AssistView["proof"]> | null;
    if (feature !== "proof") return (value as AssistView[F] | null) ?? null;
    return null;
  }

  async function savedProof(context: OwnerContext): Promise<Record<string, AssistView["proof"]>> {
    return ((await (await folder(context)).assist("proof")) as Record<string, AssistView["proof"]> | null) ?? {};
  }

  async function prepare(feature: AssistFeature, context: OwnerContext, request: string | null, promotionId?: string): Promise<Prepared> {
    const snap = await deps.numbers.snapshot(context);
    const facts = snap.facts;
    const today = todayIn(now());

    if (feature === "brief") {
      const hasData = (["foot_traffic", "pos", "reviews", "web"] as const).some((source) => snap.sources[source].rows.length > 0);
      if (!hasData || facts.facts.length < 2) return { ready: false, why: "There isn’t enough data for a brief yet. Add your foot traffic, sales or reviews on the Settings tab." };
      const weekOf = addDays(today, -weekdayOf(today));
      return {
        ready: true,
        why: null,
        task: briefTask(facts, request) as EngineTask<string, unknown>,
        build: (r, meta) => briefView(r as never, facts, meta, weekOf),
        rules: (meta) => briefByRules(facts, meta, weekOf),
      };
    }

    if (feature === "quiet") {
      const heat = snap.dashboard.heatmap;
      const quiet = heat?.quietest;
      if (!heat || !quiet) return { ready: false, why: "Quiet-Hour Fill needs about two weeks of visits by the hour. Upload a door-counter or check-in CSV on the Settings tab." };
      const window: QuietView["window"] = {
        label: quiet.label,
        average: quiet.average,
        busiestLabel: heat.busiest?.label ?? null,
        busiestAverage: heat.busiest?.average ?? null,
        source: `${heat.origin === "upload" ? "your uploaded visit CSV" : heat.origin === "demo" ? "demo data" : "visits recorded"}, ${shortDay(heat.from)} – ${shortDay(heat.to)}`,
      };
      const quietFacts = [
        { id: "quiet_window", label: "Quietest two hours", value: quiet.label },
        { id: "quiet_window_visits", label: "Average visits then", value: String(quiet.average) },
        ...(heat.busiest ? [{ id: "busy_window", label: "Busiest two hours", value: heat.busiest.label }] : []),
      ];
      const endsOn = addDays(today, QUIET_DAYS - 1);
      const base = (meta: AssistMeta) => ({ ...meta, window });
      return {
        ready: true,
        why: null,
        task: quietTask({ businessName: snap.name, kind: snap.dashboard.business.group || "local business", facts: quietFacts, request }) as EngineTask<string, unknown>,
        build: (r, meta) => quietView(r as never, quietFacts, base(meta), endsOn),
        rules: (meta) => quietByRules(quietFacts, base(meta), endsOn),
      };
    }

    if (feature === "swap") {
      const { me, all } = await deps.directory(context.record.businessId);
      if (!me) return { ready: false, why: "Neighbor Swap needs your business on the Essex Local map, to know who is nearby. It isn’t there yet." };
      const candidates = pickCandidates(me, all, context.records.map((r) => r.businessId));
      if (!candidates.length) return { ready: false, why: "No other businesses near you are on the map yet." };
      const mine = { name: snap.name, kind: me.kind, town: me.town };
      return {
        ready: true,
        why: null,
        task: swapTask({ me: mine, candidates, request }) as EngineTask<string, unknown>,
        build: (r, meta) => swapView(r as never, candidates, meta),
        rules: (meta) => swapByRules(mine, candidates, meta),
      };
    }

    // proof
    const promos = context.record.promotions;
    if (!promos.length) return { ready: false, why: "Add a promotion first. Once people have seen or used it, this report shows whether it worked." };
    const promotion = promotionId ? promos.find((p) => p.id === promotionId) : promos[0];
    if (!promotion) throw new HttpError(404, "NOT_FOUND", "That promotion isn’t on this business.");
    const numbers = proofNumbers(promotion, snap.sources, now());
    if (!numbers) return { ready: false, why: `Nothing has been recorded for “${promotion.title}” yet. Views are counted on your listing; log each use on the Promotions tab.` };
    const input = { promotion, numbers };
    return {
      ready: true,
      why: null,
      task: proofTask({ businessName: snap.name, ...input, request }) as EngineTask<string, unknown>,
      build: (r, meta) => proofView(r as never, input, meta),
      rules: (meta) => proofByRules(input, meta),
    };
  }

  /** The AI client, or why there isn't one. With keys but no allowance left, the owner is told, not given fixed text. */
  function aiFor(businessId: string): AiClient | null {
    const client = deps.ai();
    if (!client) return null;
    const ok = limiter.check(`assist:ai:${businessId}`, POLICIES.assistAiBusiness).ok && limiter.check("assist:ai:all", POLICIES.assistAiGlobal).ok;
    if (!ok) throw new HttpError(429, "RATE_LIMITED", "You’ve used the AI allowance for now. Please try again in an hour.");
    return client;
  }

  /** A model run takes seconds, long enough for the business to change hands. Asked again before anything is saved. */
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

  async function run(feature: AssistFeature, context: OwnerContext, token: string | null | undefined, caller: GateCaller, input: { request?: string | undefined; promotionId?: string | undefined }) {
    const businessId = context.record.businessId;
    const request = input.request || null;
    const prepared = await prepare(feature, context, request, input.promotionId);
    if (!prepared.ready) throw new HttpError(409, "CONFLICT", prepared.why ?? "There isn’t the data for this yet.");
    const client = aiFor(businessId);
    const at = new Date(now()).toISOString();

    let view: AssistView[AssistFeature];
    if (!client) {
      view = prepared.rules!({ mode: "rules", label: RULES_LABEL, notes: [], generatedAt: at, runId: null, request });
    } else {
      try {
        view = await audited(
          { feature: `assist-${feature}`, businessId },
          async ({ id }) => {
            const result = await runEngine(
              { client, now, timing: deps.timing, log: deps.log, allow: () => limiter.check("ai:jobs:all", POLICIES.aiJobsDaily).ok },
              prepared.task!,
            );
            return prepared.build!(result, { mode: "ai", label: engineLabel(result), notes: result.notes, generatedAt: at, runId: id, request });
          },
        );
      } catch (err) {
        if (!(err instanceof EngineFailure)) throw err;
        audit("ai_failed", who(context), caller, `business=${businessId} feature=${feature} reason=${err.reason}${err.step ? ` step=${err.step}` : ""}`);
        throw new HttpError(err.reason === "budget" ? 429 : 503, err.reason === "budget" ? "RATE_LIMITED" : "AI_UNAVAILABLE", err.message);
      }
    }
    await stillTheirs(context, token, caller);
    const tenant = await folder(context);
    if (feature === "proof") {
      const all = await savedProof(context);
      const proof = view as AssistView["proof"];
      await tenant.saveAssist("proof", { ...all, [proof.promotion.id]: proof });
    } else {
      await tenant.saveAssist(feature, view);
    }
    audit(`${feature}_written`, who(context), caller, `business=${businessId} mode=${view.mode}${view.runId ? ` run=${view.runId}` : ""}`);
    return view;
  }

  /** One run at a time per business and feature, so a double tap doesn't spend the allowance twice. */
  function once<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const pending = running.get(key) as Promise<T> | undefined;
    if (pending) return pending;
    const next = fn().finally(() => running.delete(key));
    running.set(key, next);
    return next;
  }

  async function approve(context: OwnerContext, token: string | null | undefined, caller: GateCaller, input: { title: string; description: string }) {
    const quiet = await saved(context, "quiet");
    if (!quiet) throw new HttpError(409, "CONFLICT", "Draft an offer first.");
    if (quiet.status === "approved") throw new HttpError(409, "CONFLICT", "That offer is already on your listing.");
    const businessId = context.record.businessId;
    const before = (await store.get(businessId))!.promotions;
    await deps.account.savePromotion(caller, token, { businessId, title: input.title, description: input.description, endsOn: quiet.offer.endsOn });
    const created = (await store.get(businessId))!.promotions.find((p) => !before.some((old) => old.id === p.id));
    const next: QuietView = { ...quiet, offer: { ...quiet.offer, title: input.title, description: input.description }, status: "approved", promotionId: created?.id ?? null };
    await (await folder(context)).saveAssist("quiet", next);
    audit("quiet_approved", who(context), caller, `business=${businessId}`);
    return next;
  }

  async function undo(context: OwnerContext, token: string | null | undefined, caller: GateCaller) {
    const quiet = await saved(context, "quiet");
    if (!quiet || quiet.status !== "approved" || !quiet.promotionId) throw new HttpError(409, "CONFLICT", "There’s nothing to undo.");
    const businessId = context.record.businessId;
    if ((await store.get(businessId))!.promotions.some((p) => p.id === quiet.promotionId)) {
      await deps.account.removePromotion(caller, token, { businessId, id: quiet.promotionId });
    }
    const next: QuietView = { ...quiet, status: "draft", promotionId: null };
    await (await folder(context)).saveAssist("quiet", next);
    audit("quiet_undone", who(context), caller, `business=${businessId}`);
    return next;
  }

  function featureOf(value: string): AssistFeature {
    if ((ASSIST_FEATURES as readonly string[]).includes(value)) return value as AssistFeature;
    throw new HttpError(404, "NOT_FOUND", "That isn’t available.");
  }

  return {
    /** What a feature has to show: whether it can run, and its last result. */
    async state(token: string | null | undefined, caller: GateCaller, name: string, query: Input = {}): Promise<AssistState> {
      const feature = featureOf(name);
      const context = await resolve(token, caller, `${feature}_view`, "assistRead");
      const { promotionId } = await accept(runSchema.pick({ promotionId: true }), await scoped(context, caller, query));
      const prepared = await prepare(feature, context, null, promotionId);
      const snap = feature === "proof" ? await deps.numbers.snapshot(context) : null;
      const proofs = feature === "proof" ? await savedProof(context) : null;
      const shownPromo = promotionId ?? context.record.promotions[0]?.id;
      return {
        feature,
        business: (await analytics.tenant(context.record.businessId).profile())?.name || "Your business",
        ready: prepared.ready,
        why: prepared.why,
        aiConfigured: deps.ai() !== null,
        result: feature === "proof" ? (shownPromo ? (proofs![shownPromo] ?? null) : null) : await saved(context, feature),
        ...(snap
          ? { promotions: context.record.promotions.map((p) => ({ id: p.id, title: p.title, hasEvents: snap.sources.promotions.rows.some((r) => r.promoId === p.id) })) }
          : {}),
      };
    },

    /** Runs a feature, approves Quiet-Hour Fill's offer, or takes it off again. */
    async act(token: string | null | undefined, caller: GateCaller, name: string, input: Input): Promise<AssistView[AssistFeature]> {
      const feature = featureOf(name);
      const context = await resolve(token, caller, `${feature}_action`, "assistWrite");
      const action = await accept(assistActionSchema, await scoped(context, caller, input));
      if (action.action === "run") {
        return once(`${context.record.businessId}:${feature}:${action.promotionId ?? ""}`, () => run(feature, context, token, caller, action));
      }
      if (feature !== "quiet") throw new HttpError(422, "VALIDATION_FAILED", "Only Quiet-Hour Fill offers are approved.");
      if (action.action === "approve") return approve(context, token, caller, await accept(approveSchema, action));
      return undo(context, token, caller);
    },

    /** Read for the dashboard's Overview: whether the brief for this week exists. Never runs a model. */
    async summary(token: string | null | undefined, caller: GateCaller, query: Input = {}) {
      const context = await resolve(token, caller, "summary", "assistRead");
      await accept(noQuerySchema, await scoped(context, caller, query));
      return { brief: await saved(context, "brief"), awaitingReview: awaitsReview(context.record, deps.claimReview ?? false) };
    },
  };
}

export type AssistService = ReturnType<typeof createAssistService>;
