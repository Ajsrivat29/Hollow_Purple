/**
 * Owner Analytics: everything the /api/analytics routes do.
 *
 * Which business is meant comes from one place only, the owner gate
 * (lib/server/account/gate.ts): the account session decides. No method takes a
 * business id from a caller. A request that names one anyway is only checked:
 * anything but the session's business is "not found", and logged. Users who own
 * nothing get the same answer. Owners with several businesses switch by position
 * in their own list.
 *
 * Plain inputs and plain data with dependencies injected, so it is tested
 * without HTTP.
 */
import { randomBytes } from "node:crypto";

import { z } from "zod";

import {
  ACTION_TYPES,
  exportQuerySchema,
  HISTORY_DAYS,
  importSchema,
  insightActionSchema,
  noQuerySchema,
  rangeQuerySchema,
  redemptionSchema,
  removeImportSchema,
  switchBusinessSchema,
  type Dashboard,
  type DateRange,
  type InsightsView,
  type RangeQuery,
} from "../../analytics/types.ts";
import type { SiteCategory, SiteRecord } from "../../sites/schemas.ts";
import type { CategoryId } from "../../types.ts";
import { accept, createOwnerGate, type GateCaller, type Input, type OwnerContext } from "../account/gate.ts";
import { awaitsReview } from "../account/ownership.ts";
import type { AccountService } from "../account/service.ts";
import type { AccountSessions } from "../account/session.ts";
import { audited } from "../ai/audit.ts";
import { AiUnavailableError, type AiClient } from "../ai/providers.ts";
import { HttpError } from "../sites/http.ts";
import { POLICIES, type Limiter } from "../sites/limits.ts";
import type { SiteStore } from "../sites/store.ts";
import { loadSources, sourceStatuses, type Sources } from "./adapters.ts";
import { draftPost, draftReply, labelFor, recommend, type PlannedAction } from "./ai.ts";
import { localAverages } from "./benchmark.ts";
import {
  compareSection,
  customersSection,
  heatmapSection,
  promotionsSection,
  RangeError422,
  resolveRange,
  reviewsSection,
  todaySection,
  webSection,
  weekdayFacts,
} from "./calc.ts";
import { CsvError, importCsv } from "./csv.ts";
import { buildCsv, buildPdf } from "./export.ts";
import { buildFacts, type FactContext } from "./facts.ts";
import { GROUP_LABELS, type AnalyticsStore, type Group, type Profile } from "./store.ts";
import { addDays, shortDay, todayIn } from "./time.ts";

export interface AnalyticsDeps {
  store: SiteStore;
  analytics: AnalyticsStore;
  sessions: AccountSessions;
  account: Pick<AccountService, "savePromotion" | "removePromotion">;
  limiter: Limiter;
  /** Signs the fingerprints that replace customer ids in uploads. */
  secret: string;
  /** Null when no AI key is set up. */
  ai: () => AiClient | null;
  claimReview?: boolean;
  /** The directory listing behind a business id, for its name and kind. */
  listing?: (businessId: string) => Promise<{ name: string; categoryId: CategoryId | null }>;
  now?: () => number;
  log?: (line: string) => void;
}

export type AnalyticsCaller = GateCaller;

/** When the AI couldn't be reached, try again after this long instead of keeping the rules text all day. */
export const RULES_RETRY_MS = 10 * 60_000;

const SITE_GROUPS: Record<SiteCategory, Group> = { restaurant: "food", salon: "beauty", repair: "services", medical: "health", retail: "shops" };
const LISTING_GROUPS: Partial<Record<CategoryId, Group>> = {
  restaurants: "food",
  cafes: "food",
  salons: "beauty",
  retail: "shops",
  groceries: "shops",
  pharmacies: "health",
  doctors: "health",
  hospitals: "health",
  services: "services",
};

const factView = z.object({ id: z.string(), label: z.string(), value: z.string() });
const cited = z.object({ text: z.string(), facts: z.array(factView) });
const storedSchema = z.object({
  v: z.literal(1),
  generatedAt: z.number(),
  mode: z.enum(["ai", "rules"]),
  planner: z.string(),
  writer: z.string(),
  reviewer: z.string().optional(),
  headline: cited.nullable(),
  insights: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      text: z.string(),
      facts: z.array(factView),
      action: z.object({
        type: z.enum(ACTION_TYPES),
        label: z.string(),
        preview: z.string(),
        promotion: z.object({ title: z.string(), description: z.string(), endsOn: z.string() }).optional(),
        review: z.object({ rating: z.number(), text: z.string() }).optional(),
      }),
      done: z.object({ message: z.string(), draft: z.string().nullable(), promotionId: z.string().nullable() }).nullable(),
    }),
  ),
  summaries: z.object({ traffic: cited, reviews: cited, web: cited, promotions: cited, customers: cited }).partial(),
});
type Stored = z.infer<typeof storedSchema>;
type Done = NonNullable<Stored["insights"][number]["done"]>;

const fileName = (name: string) => name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "business";

type Context = OwnerContext;

export function createAnalyticsService(deps: AnalyticsDeps) {
  const { store, analytics, sessions, limiter } = deps;
  const now = deps.now ?? Date.now;
  const claimReview = deps.claimReview ?? false;
  const generating = new Map<string, Promise<Stored>>();
  const queues = new Map<string, Promise<unknown>>();

  const { audit, resolve, scoped } = createOwnerGate({ area: "analytics", store, sessions, limiter, ipPolicy: POLICIES.analyticsIp, log: deps.log });

  /** The business's data folder, with its name and kind filled in. */
  async function describe(record: SiteRecord) {
    let profile: Profile = await analytics.claim(record.businessId, record.claimedBy!.contactHash);
    const tenant = analytics.tenant(record.businessId);
    if (!profile.demo || !profile.name) {
      const [draft, listing] = await Promise.all([
        store.getDraft(record.businessId),
        deps.listing ? deps.listing(record.businessId).catch(() => null) : null,
      ]);
      const name = (draft?.facts.businessName ?? listing?.name ?? profile.name).slice(0, 120);
      const group = draft ? SITE_GROUPS[draft.facts.category] : ((listing?.categoryId ? LISTING_GROUPS[listing.categoryId] : undefined) ?? profile.group);
      if (name !== profile.name || group !== profile.group) profile = await tenant.saveProfile({ ...profile, name, group });
    }
    return { tenant, profile, name: profile.name || "Your business" };
  }

  async function board(context: Context, range: DateRange): Promise<{ dashboard: Dashboard; sources: Sources }> {
    const at = now();
    const today = todayIn(at);
    const mine = await describe(context.record);
    const sources = await loadSources(mine.tenant, mine.profile, { from: addDays(today, -(HISTORY_DAYS - 1)), to: today, now: at });
    const group = mine.profile.group;
    const local = group
      ? await localAverages(
          { analytics, records: () => store.list(), claimReview },
          { businessIds: context.records.map((r) => r.businessId), group, demo: Boolean(mine.profile.demo), now: at },
        )
      : { averages: {}, note: "A local average appears once we know what kind of business this is." };
    const businesses = await Promise.all(
      context.records.map(async (r, position) => ({
        position,
        name: r.businessId === context.record.businessId ? mine.name : (await describe(r)).name,
        active: r.businessId === context.record.businessId,
      })),
    );
    return {
      sources,
      dashboard: {
        business: { name: mine.name, group: group ? GROUP_LABELS[group] : "" },
        businesses,
        range,
        generatedAt: new Date(at).toISOString(),
        demo: Boolean(mine.profile.demo),
        sources: sourceStatuses(sources),
        today: todaySection(sources, at),
        heatmap: heatmapSection(sources.foot_traffic, range, at),
        reviews: reviewsSection(sources.reviews, range, at),
        web: webSection(sources.web, range, at),
        promotions: promotionsSection(sources.promotions, sources.pos, context.record.promotions, at),
        customers: customersSection(sources.foot_traffic, sources.pos, range, at),
        compare: compareSection(sources, at, local),
      },
    };
  }

  function rangeFor(query: RangeQuery): DateRange {
    try {
      return resolveRange(query, now());
    } catch (err) {
      if (!(err instanceof RangeError422)) throw err;
      throw new HttpError(422, "VALIDATION_FAILED", err.message, { fields: [{ path: err.field, message: err.message }] });
    }
  }

  /* ───────────────────────────── recommendations ─────────────────────── */

  async function facts(context: Context): Promise<FactContext> {
    const { dashboard, sources } = await board(context, rangeFor({ range: "30d" }));
    return buildFacts(dashboard, weekdayFacts(sources.foot_traffic, now()), {
      awaitingReview: awaitsReview(context.record, claimReview),
      reviews: sources.reviews.rows,
    });
  }

  /** The AI client, unless there is none or this business (or everyone) has used up the allowance. */
  async function aiFor(businessId: string): Promise<AiClient | null> {
    const client = deps.ai();
    if (!client) return null;
    const allowed =
      (await limiter.checkAsync(`analytics:ai:${businessId}`, POLICIES.analyticsAiBusiness)).ok &&
      (await limiter.checkAsync("analytics:ai:all", POLICIES.analyticsAiGlobal)).ok;
    return allowed ? client : null;
  }

  async function cached(businessId: string, day: string): Promise<Stored | null> {
    const parsed = storedSchema.safeParse(await analytics.tenant(businessId).insights(day));
    return parsed.success ? parsed.data : null;
  }

  /** One set per business per day. */
  async function recommendations(context: Context): Promise<Stored> {
    const id = context.record.businessId;
    const day = todayIn(now());
    await describe(context.record); // clears anything left from a previous claim before reading
    const kept = await cached(id, day);
    if (kept && (kept.mode === "ai" || !deps.ai() || now() - kept.generatedAt < RULES_RETRY_MS)) return kept;
    const key = `${id}:${day}`;
    let pending = generating.get(key);
    if (!pending) {
      pending = (async () => {
        const client = await aiFor(id);
        const context2 = await facts(context);
        let made: Awaited<ReturnType<typeof recommend>>;
        try {
          made = client
            ? await audited({ feature: "analytics-insights", businessId: id }, () => recommend(context2, day, client), (r) => ({ outcome: r.mode, ...(r.mode === "rules" ? { reason: r.planner } : {}) }))
            : await recommend(context2, day, null);
        } catch (err) {
          if (!(err instanceof AiUnavailableError)) throw err;
          deps.log?.(`[analytics] event=ai_failed business=${id} failures=${err.failures.length}`);
          throw new HttpError(503, "AI_UNAVAILABLE", "The AI couldn’t write your recommendations just now, and nothing unchecked is shown instead. Please try again in a minute.");
        }
        const stored: Stored = storedSchema.parse({
          v: 1,
          generatedAt: now(),
          ...made,
          insights: made.insights.map((i) => ({ ...i, id: randomBytes(8).toString("hex"), done: null })),
        });
        await analytics.tenant(id).saveInsights(day, stored);
        return stored;
      })().finally(() => generating.delete(key));
      generating.set(key, pending);
    }
    return pending;
  }

  function show(stored: Stored): InsightsView {
    return {
      mode: stored.mode,
      label: labelFor(stored, Boolean(deps.ai())),
      generatedAt: new Date(stored.generatedAt).toISOString(),
      headline: stored.headline,
      insights: stored.insights.map(({ id, title, text, facts, action, done }) => ({
        id,
        title,
        text,
        facts,
        action: { type: action.type, label: action.label, preview: action.preview },
        done: done ? { message: done.message, draft: done.draft, canUndo: done.promotionId !== null } : null,
      })),
      summaries: stored.summaries,
    };
  }

  /** One change at a time per business, so a double tap can't do something twice. */
  function inTurn<T>(businessId: string, fn: () => Promise<T>): Promise<T> {
    const next = (queues.get(businessId) ?? Promise.resolve()).then(fn, fn);
    queues.set(businessId, next.catch(() => undefined));
    return next;
  }

  async function perform(context: Context, token: string, caller: AnalyticsCaller, action: PlannedAction): Promise<Done> {
    const businessId = context.record.businessId;
    if (action.type === "create_promotion") {
      const promotion = action.promotion!;
      const before = (await store.get(businessId))!.promotions;
      if (before.some((p) => p.title === promotion.title && Date.parse(p.expiresAt) > now())) {
        return { message: "That promotion is already on your listing.", draft: null, promotionId: null };
      }
      await deps.account.savePromotion(caller, token, { businessId, ...promotion });
      const created = (await store.get(businessId))!.promotions.find((p) => !before.some((old) => old.id === p.id));
      return {
        message: awaitsReview(context.record, claimReview)
          ? "Saved. It will show on your listing once your claim is approved."
          : `Done. It’s on your listing until ${shortDay(promotion.endsOn)}.`,
        draft: null,
        promotionId: created?.id ?? null,
      };
    }
    const honestly = async <T,>(fn: () => Promise<T>): Promise<T> => {
      try {
        return await fn();
      } catch (err) {
        if (!(err instanceof AiUnavailableError)) throw err;
        throw new HttpError(503, "AI_UNAVAILABLE", "The AI couldn’t write that draft just now. Please try again in a minute.");
      }
    };
    if (action.type === "draft_review_reply") {
      const client = await aiFor(businessId);
      const name = (await describe(context.record)).name;
      const draft = await honestly(() => (client ? audited({ feature: "analytics-reply", businessId }, () => draftReply(action.review!, name, client)) : draftReply(action.review!, name, null)));
      return {
        message: draft.by === "ai" ? "AI-written reply. Read it, then copy it. Nothing was posted." : "A standard reply to adapt. Nothing was posted.",
        draft: draft.text,
        promotionId: null,
      };
    }
    if (action.type === "draft_post") {
      const client = await aiFor(businessId);
      const known = await facts(context);
      const draft = await honestly(() => (client ? audited({ feature: "analytics-post", businessId }, () => draftPost(known, client)) : draftPost(known, null)));
      return {
        message: draft.by === "ai" ? "AI-written post. Read it, then copy it. Nothing was posted." : "A standard post to adapt. Nothing was posted.",
        draft: draft.text,
        promotionId: null,
      };
    }
    return { message: "Add the missing data under “Your data” below.", draft: null, promotionId: null };
  }

  async function onInsight(
    token: string | null | undefined,
    caller: AnalyticsCaller,
    input: Input,
    event: string,
    change: (context: Context, item: Stored["insights"][number]) => Promise<void>,
  ): Promise<InsightsView> {
    const context = await resolve(token, caller, event, "analyticsWrite");
    const { insightId } = await accept(insightActionSchema, await scoped(context, caller, input));
    const id = context.record.businessId;
    return inTurn(id, async () => {
      const day = todayIn(now());
      await describe(context.record);
      const stored = await cached(id, day);
      const item = stored?.insights.find((i) => i.id === insightId);
      if (!stored || !item) throw new HttpError(404, "NOT_FOUND", "That recommendation has changed. Reload to see the latest.");
      await change(context, item);
      await analytics.tenant(id).saveInsights(day, stored);
      return show(stored);
    });
  }

  /** Everything the numbers say about the signed-in owner's business, for the owner assistants. Takes a context their own gate resolved. */
  async function snapshot(context: Context) {
    const range = rangeFor({ range: "30d" });
    const mine = await describe(context.record);
    const { dashboard, sources } = await board(context, range);
    const facts = buildFacts(dashboard, weekdayFacts(sources.foot_traffic, now()), { awaitingReview: awaitsReview(context.record, claimReview), reviews: sources.reviews.rows });
    return { dashboard, sources, facts, profile: mine.profile, name: mine.name };
  }

  return {
    snapshot,

    async dashboard(token: string | null | undefined, caller: AnalyticsCaller, query: Input): Promise<Dashboard> {
      const context = await resolve(token, caller, "view", "analyticsRead");
      return (await board(context, rangeFor(await accept(rangeQuerySchema, await scoped(context, caller, query))))).dashboard;
    },

    async insights(token: string | null | undefined, caller: AnalyticsCaller, query: Input = {}): Promise<InsightsView> {
      const context = await resolve(token, caller, "insights", "analyticsRead");
      await accept(noQuerySchema, await scoped(context, caller, query));
      return show(await recommendations(context));
    },

    /** "Do it for me". The caller only points at a recommendation; what it does was decided when it was made. */
    act(token: string | null | undefined, caller: AnalyticsCaller, input: Input): Promise<InsightsView> {
      return onInsight(token, caller, input, "action", async (context, item) => {
        item.done ??= await perform(context, token!, caller, item.action);
      });
    },

    undo(token: string | null | undefined, caller: AnalyticsCaller, input: Input): Promise<InsightsView> {
      return onInsight(token, caller, input, "undo", async (context, item) => {
        if (!item.done?.promotionId) throw new HttpError(409, "CONFLICT", "There’s nothing to undo.");
        await deps.account.removePromotion(caller, token, { businessId: context.record.businessId, id: item.done.promotionId });
        item.done = null;
      });
    },

    async export(token: string | null | undefined, caller: AnalyticsCaller, query: Input) {
      const context = await resolve(token, caller, "export", "analyticsExport");
      const { format, ...rest } = await accept(exportQuerySchema, await scoped(context, caller, query));
      const range = rangeFor(rest);
      const { dashboard, sources } = await board(context, range);
      // Whatever recommendations already exist today; exporting never calls a model.
      const kept = await cached(context.record.businessId, todayIn(now()));
      const insights = kept ? show(kept) : null;
      return {
        filename: `essex-local-${fileName(dashboard.business.name)}-${range.from}-to-${range.to}.${format}`,
        contentType: format === "csv" ? "text/csv; charset=utf-8" : "application/pdf",
        body: format === "csv" ? Buffer.from(`\uFEFF${buildCsv(dashboard, sources, insights)}`, "utf8") : buildPdf(dashboard, insights),
      };
    },

    async importData(token: string | null | undefined, caller: AnalyticsCaller, input: Input) {
      const context = await resolve(token, caller, "import", "analyticsImport");
      const { source, csv } = await accept(importSchema, await scoped(context, caller, input));
      const id = context.record.businessId;
      await describe(context.record);
      let parsed: ReturnType<typeof importCsv>;
      try {
        parsed = importCsv(source, csv, { businessId: id, secret: deps.secret, now: now() });
      } catch (err) {
        if (!(err instanceof CsvError)) throw err;
        throw new HttpError(422, "VALIDATION_FAILED", err.message, { fields: [{ path: "csv", message: err.message }] });
      }
      const tenant = analytics.tenant(id);
      await tenant.saveUpload(source, parsed.rows, new Date(now()).toISOString());
      await tenant.clearInsights();
      audit("imported", context.session.contactHash.slice(0, 12), caller, `business=${id} source=${source} rows=${parsed.rows.length}`);
      return { imported: parsed.rows.length, skipped: parsed.skipped };
    },

    async removeImport(token: string | null | undefined, caller: AnalyticsCaller, input: Input) {
      const context = await resolve(token, caller, "import_removed", "analyticsWrite");
      const { source } = await accept(removeImportSchema, await scoped(context, caller, input));
      await describe(context.record);
      const tenant = analytics.tenant(context.record.businessId);
      await tenant.removeUpload(source);
      await tenant.clearInsights();
      // The tags hold quotes from the reviews, so they go with them.
      if (source === "reviews") await tenant.clearThemes();
      return { ok: true as const };
    },

    async logRedemption(token: string | null | undefined, caller: AnalyticsCaller, input: Input) {
      const context = await resolve(token, caller, "redemption", "analyticsWrite");
      const redemption = await accept(redemptionSchema, await scoped(context, caller, input));
      if (!context.record.promotions.some((p) => p.id === redemption.promotionId)) {
        throw new HttpError(404, "NOT_FOUND", "That promotion isn’t on this business.");
      }
      await describe(context.record);
      await analytics.tenant(context.record.businessId).append([
        {
          business_id: context.record.businessId,
          ts: now(),
          source: "promotions",
          metric: "promo_redemption",
          value: redemption.count,
          origin: "live",
          promoId: redemption.promotionId,
          ...(redemption.amount === undefined ? {} : { amount: redemption.amount }),
        },
      ]);
      return { ok: true as const };
    },

    async switchBusiness(token: string | null | undefined, caller: AnalyticsCaller, input: Input) {
      const context = await resolve(token, caller, "switch", "analyticsWrite");
      const own = context.records.map((r) => r.businessId);
      const { position } = await accept(switchBusinessSchema, await scoped(context, caller, input, own));
      const target = context.records[position];
      if (!target) throw new HttpError(422, "VALIDATION_FAILED", "Choose one of your businesses.");
      await sessions.setActive(token, target.businessId);
      return { ok: true as const };
    },
  };
}

export type AnalyticsService = ReturnType<typeof createAnalyticsService>;
