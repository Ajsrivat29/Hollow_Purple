/**
 * Owner Analytics recommendations, with both providers faked at the HTTP level:
 * the plan → write path, no invented numbers, falling back when either or both
 * are down, caching, and what "Do it for me" really does.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createUsers } from "@/lib/server/account/users";
import { createAccountService } from "@/lib/server/account/service";
import { createAccountSessions, type AccountSessions } from "@/lib/server/account/session";
import { loadSource } from "@/lib/server/analytics/adapters";
import { availableActions, claimProblem, draftPost, draftReply, redact, rulesPlan, rulesWrite } from "@/lib/server/analytics/ai";
import { weekdayFacts } from "@/lib/server/analytics/calc";
import { buildFacts, type FactContext } from "@/lib/server/analytics/facts";
import { DEMO_OWNERS, seedDemo } from "@/lib/server/analytics/seed";
import { createAnalyticsService, RULES_RETRY_MS, type AnalyticsService } from "@/lib/server/analytics/service";
import { createAnalyticsStore, type AnalyticsStore } from "@/lib/server/analytics/store";
import { addDays, instantOf } from "@/lib/server/analytics/time";
import { AiUnavailableError, createAiClient } from "@/lib/server/ai/providers";
import { createLimiter, POLICIES, type Limiter } from "@/lib/server/sites/limits";
import { createOtpService, normalizeContact } from "@/lib/server/sites/otp";
import { createSiteStore, type SiteStore } from "@/lib/server/sites/store";
import { ALL_KEYS, fakeProviders, testClientOptions, type FakeCall, type FakeReply } from "./helpers/fake-ai";

const SECRET = "analytics-ai-secret-".repeat(3);
const BAKERY = "demo-liv-bakery";
const [MARIA] = DEMO_OWNERS;

const factsIn = (call: FakeCall) => JSON.parse(/<facts>\n([\s\S]*?)\n<\/facts>/.exec(call.prompt)![1]) as { id: string; value: string }[];

/** A model that behaves: it plans with real fact ids and writes with placeholders. */
function wellBehaved(call: FakeCall): FakeReply {
  if (call.role === "analytics-reviewer") return { json: { ok: true, score: 5, problem: "" } };
  if (call.role === "analytics-planner") {
    const allowed = /Allowed actions: ([^.]+)\./.exec(call.prompt)![1].split(", ");
    const wanted = Number(/Give (\d) recommendations/.exec(call.prompt)![1]);
    const ids = factsIn(call).map((f) => f.id);
    return {
      json: {
        headline: { factIds: ["slow_day"], angle: "quiet day" },
        insights: allowed.slice(0, wanted).map((action, i) => ({ action, goal: "help", factIds: [ids[i]] })),
        summaries: ["traffic"],
      },
    };
  }
  if (call.role === "analytics-writer") {
    const plan = JSON.parse(/<plan>\n([\s\S]*?)\n<\/plan>/.exec(call.prompt)![1]) as { insights: { factIds: string[] }[] };
    return {
      json: {
        headline: "{slow_day} is your quiet one.",
        insights: plan.insights.map((i) => ({ title: "A good idea", text: `Have a look at {${i.factIds[0]}} this week.` })),
        summaries: { traffic: "Busiest: {busy_window}." },
      },
    };
  }
  return { json: { text: "Thank you for telling us, and we are sorry it fell short. We would love to do better next time." } };
}

let dir: string;
let clock: number;
let store: SiteStore;
let analytics: AnalyticsStore;
let sessions: AccountSessions;
let limiter: Limiter;
let service: AnalyticsService;
let token: string;
let calls: FakeCall[];
let client: ReturnType<typeof createAiClient> | null;
let fetchImpl: typeof fetch;
let handler: (call: FakeCall) => FakeReply;

const hashOf = (email: string) => createOtpService({ secret: SECRET, sender: null }).contactHash(normalizeContact(email));
const caller = { ip: "7.7.7.7" };

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "essex-analytics-ai-"));
  clock = instantOf("2026-12-03", 10);
  const now = () => clock;
  handler = wellBehaved;
  const fake = fakeProviders((call) => handler(call));
  calls = fake.calls;
  fetchImpl = fake.fetchImpl;
  client = createAiClient(testClientOptions(fake.fetchImpl).options);
  store = createSiteStore(dir);
  analytics = createAnalyticsStore(path.join(dir, "analytics"));
  sessions = createAccountSessions({ dir: path.join(dir, "account-sessions"), secret: SECRET, now });
  limiter = createLimiter(now);
  const account = createAccountService({ store, limiter, otp: createOtpService({ secret: SECRET, sender: null, now }), sessions, users: createUsers({ dir: path.join(dir, "users"), secret: SECRET, now }), mailer: null, analytics, now });
  service = createAnalyticsService({ store, analytics, sessions, account, limiter, secret: SECRET, ai: () => client, now });
  await seedDemo({ store, analytics, secret: SECRET, now: clock });
  token = await sessions.create({ contactHash: hashOf(MARIA.email), email: MARIA.email, active: MARIA.businesses[0] });
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const insights = () => service.insights(token, caller);
const down: FakeReply = { status: 503 };

describe("every agent gets part of the writing", () => {
  const useAll = () => (client = createAiClient(testClientOptions(fetchImpl, { keys: ALL_KEYS }).options));

  it("hands the headline, recommendations and summaries to different writers", async () => {
    useAll();
    const view = await insights();
    expect(view.label).toBe("AI generated · planned by Gemini, written by Groq, Gemini and NVIDIA, checked by Gemini");
    expect(calls.filter((c) => c.role === "analytics-writer").map((c) => c.provider).sort()).toEqual(["gemini", "groq", "nvidia"]);
    expect(view.insights).toHaveLength(3);
    expect(view.summaries.traffic!.text).toMatch(/^Busiest: /);
  });

  it("shares a silent writer's part with the others", async () => {
    useAll();
    handler = (call) => (call.provider === "openrouter" ? down : wellBehaved(call));
    const view = await insights();
    expect(view.mode).toBe("ai");
    expect(view.label).not.toContain("OpenRouter");
  });
});

describe("Gemini plans, Groq and Gemini write", () => {
  it("fills every number in from the data and says who did what", async () => {
    const view = await insights();
    expect(view.mode).toBe("ai");
    expect(view.label).toBe("AI generated · planned by Gemini, written by Groq and Gemini, checked by Gemini");
    expect(calls.map((c) => [c.role, c.provider])).toEqual([["analytics-planner", "gemini"], ["analytics-writer", "groq"], ["analytics-writer", "gemini"], ["analytics-writer", "groq"], ["analytics-reviewer", "gemini"]]);
    const slow = factsIn(calls[0]).find((f) => f.id === "slow_day")!.value;
    expect(view.headline).toEqual({ text: `${slow} is your quiet one.`, facts: [{ id: "slow_day", label: "Slowest day", value: slow }] });
    expect(view.insights.length).toBe(3);
    for (const item of view.insights) {
      expect(item.facts.length).toBeGreaterThan(0);
      expect(item.text).toContain(item.facts[0].value);
      expect(item.text).not.toMatch(/[{}]/);
    }
    expect(view.summaries.traffic!.text).toMatch(/^Busiest: \w+days /);
  });

  it("sends only this business's facts, and no ids, emails or review dumps", async () => {
    await insights();
    const sent = calls.map((c) => c.prompt).join("\n");
    expect(sent).not.toMatch(/demo-|example\.com|Willow|Northfield|Juniper/);
  });

  it("lets Groq plan when Gemini is down", async () => {
    handler = (call) => (call.provider === "gemini" ? down : wellBehaved(call));
    const view = await insights();
    expect(view.label).toBe("AI generated · planned by Groq, written by Groq, checked by Groq");
  });

  it("lets Gemini write when Groq is down", async () => {
    handler = (call) => (call.provider === "groq" ? down : wellBehaved(call));
    expect((await insights()).label).toBe("AI generated · planned by Gemini, written by Gemini, checked by Gemini");
  });

  it("shows an honest error when every provider is down, never fixed text in the AI's place", async () => {
    handler = () => down;
    await expect(insights()).rejects.toMatchObject({ status: 503, code: "AI_UNAVAILABLE" });
    // Nothing was saved, so the next try asks the models again.
    handler = wellBehaved;
    expect((await insights()).mode).toBe("ai");
  });

  it("has a separate reviewer score it, and writes it again when the score is under four", async () => {
    let reviews = 0;
    handler = (call) => (call.role === "analytics-reviewer" ? { json: reviews++ === 0 ? { ok: false, score: 2, problem: "calls a fall a rise" } : { ok: true, score: 5, problem: "" } } : wellBehaved(call));
    const view = await insights();
    expect(view.mode).toBe("ai");
    expect(calls.filter((c) => c.role === "analytics-reviewer")).toHaveLength(2);
    const writes = calls.filter((c) => c.role === "analytics-writer");
    expect(writes.at(-1)!.prompt).toContain("calls a fall a rise");
  });

  it("refuses to show a check-up the reviewer turned down twice", async () => {
    handler = (call) => (call.role === "analytics-reviewer" ? { json: { ok: false, score: 2, problem: "made up" } } : wellBehaved(call));
    await expect(insights()).rejects.toMatchObject({ status: 503 });
  });

  it.each([
    ["typed digits", "You had 5000 visits, {slow_day} aside.", /do not type digits/],
    ["number words", "Visits doubled on {slow_day}.", /number words/],
    ["a made-up fact", "Look at {secret_sales}.", /not one of the facts/],
    ["a weekday of its own", "Sunday beats {slow_day}.", /days or months/],
    ["no number at all", "Things are going great.", /at least one/],
  ])("rejects %s, asks again, and never shows it", async (_name, bad, why) => {
    handler = (call) => {
      if (call.role !== "analytics-writer") return wellBehaved(call);
      const good = wellBehaved(call) as { json: { headline: string } };
      return { json: { ...good.json, headline: bad } };
    };
    // Every writer keeps getting it wrong: an honest error, and the bad text is never shown.
    const failed = await insights().catch((err: unknown) => err);
    expect(failed).toMatchObject({ status: 503, code: "AI_UNAVAILABLE" });
    expect(JSON.stringify(failed)).not.toContain(bad.slice(0, 20));
    const writes = calls.filter((c) => c.role === "analytics-writer");
    expect(writes.some((w) => w.prompt.includes("previous reply was rejected") && why.test(w.prompt))).toBe(true);
  });

  it("refuses a plan that points at facts or actions that don't exist", async () => {
    handler = (call) =>
      call.role === "analytics-planner" ? { json: { headline: { factIds: ["nope"] }, insights: [{ factIds: ["nope"], goal: "x", action: "wire_money" }] } } : wellBehaved(call);
    const view = await insights();
    expect(view.label).toBe("AI generated · planned by fixed rules, written by Groq and Gemini, checked by Gemini");
    expect(view.insights.map((i) => i.action.type)).not.toContain("wire_money");
  });
});

describe("once a day per business", () => {
  it("reuses today's answer, including for simultaneous requests, and makes a new one tomorrow", async () => {
    const [a, b] = await Promise.all([insights(), insights()]);
    expect(a).toEqual(b);
    await insights();
    // Plan, three parts written, review.
    expect(calls).toHaveLength(5);
    clock = instantOf(addDays("2026-12-03", 1), 9);
    token = await sessions.create({ contactHash: hashOf(MARIA.email), email: MARIA.email, active: MARIA.businesses[0] });
    await insights();
    expect(calls).toHaveLength(10);
  });

  it("keeps a no-keys rules set only for a while, then tries the AI once keys exist", async () => {
    const keyed = client;
    client = null;
    expect((await insights()).mode).toBe("rules");
    client = keyed;
    expect((await insights()).mode).toBe("rules");
    clock += RULES_RETRY_MS + 1000;
    expect((await insights()).mode).toBe("ai");
  });

  it("stops calling models once this business has used its allowance", async () => {
    for (let i = 0; i < POLICIES.analyticsAiBusiness.max; i++) limiter.check(`analytics:ai:${BAKERY}`, POLICIES.analyticsAiBusiness);
    expect((await insights()).mode).toBe("rules");
    expect(calls).toHaveLength(0);
  });
});

describe("Do it for me", () => {
  it("adds the promotion once, whatever the model wrote, and can undo it", async () => {
    const view = await insights();
    const item = view.insights.find((i) => i.action.type === "create_promotion")!;
    expect(item.action.preview).toMatch(/^Adds this promotion to your listing until Dec 31: “\w+day (morning|afternoon|evening) special/);
    expect(item.action.preview).not.toMatch(/%|\$|free/i);
    const count = async () => (await store.get(BAKERY))!.promotions.length;
    const before = await count();

    const [first] = await Promise.all([service.act(token, caller, { insightId: item.id }), service.act(token, caller, { insightId: item.id })]);
    expect(await count()).toBe(before + 1);
    expect(first.insights.find((i) => i.id === item.id)!.done).toMatchObject({ canUndo: true, draft: null });

    const undone = await service.undo(token, caller, { insightId: item.id });
    expect(await count()).toBe(before);
    expect(undone.insights.find((i) => i.id === item.id)!.done).toBeNull();
  });

  const review = { rating: 2, text: "Rude. Email me at pat@example.com or 973-555-0188, see http://x.test <script>" };

  it("drafts a reply without showing the model any contact details", async () => {
    const fake = fakeProviders(wellBehaved);
    const draft = await draftReply(review, "Shop", createAiClient(testClientOptions(fake.fetchImpl).options));
    expect(draft.by).toBe("ai");
    expect(fake.calls[0].prompt).toContain("[email]");
    expect(fake.calls[0].prompt).not.toMatch(/pat@|973|x\.test|<script/);
    expect(redact("call +1 (973) 555-0188 now")).toBe("call [number] now");
  });

  it("throws away a reply that offers something free and says so, with no standard text in its place", async () => {
    const fake = fakeProviders(() => ({ json: { text: "So sorry! Come back and your next coffee is free, on us." } }));
    await expect(draftReply(review, "Shop", createAiClient(testClientOptions(fake.fetchImpl).options))).rejects.toBeInstanceOf(AiUnavailableError);
    // Only with no AI at all is the standard reply used, and it is marked as such.
    const plain = await draftReply(review, "Shop", null);
    expect(plain.by).toBe("rules");
    expect(plain.text).not.toMatch(/free/i);
  });

  it("always has three things to suggest, thanking a happy reviewer when nobody is unhappy", async () => {
    const context = await contextFor(BAKERY);
    for (const rating of [1, 5]) {
      const shown = { ...context, reviewToAnswer: { rating, text: "words", date: "2026-12-01" } };
      const actions = availableActions(shown, "2026-12-03");
      expect(rulesPlan(shown, actions).insights).toHaveLength(3);
      expect(actions.draft_review_reply!.preview).toContain(rating === 1 ? "a reply to your latest 1-star" : "a thank-you for your latest 5-star");
    }
    expect((await draftReply({ rating: 5, text: "Lovely" }, "Shop", null)).text).not.toMatch(/sorry/i);
  });

  it("drafts a post from facts only", async () => {
    const context = await contextFor(BAKERY);
    const fake = fakeProviders(() => ({ json: { text: "Our neighbors love our {top_praise}. Come taste it for yourself!" } }));
    const draft = await draftPost(context, createAiClient(testClientOptions(fake.fetchImpl).options));
    expect(draft.text).toBe(`Our neighbors love our ${context.facts.find((f) => f.id === "top_praise")!.value}. Come taste it for yourself!`);
    expect(factsIn(fake.calls[0]).map((f) => f.id)).not.toContain("revenue_week");
    expect((await draftPost(context, null)).text).toContain("Hearth & Crumb Bakery");
  });
});

/** The facts the pipeline would be given, built the same way the service builds them. */
async function contextFor(businessId: string): Promise<FactContext> {
  const owner = DEMO_OWNERS.find((o) => (o.businesses as readonly string[]).includes(businessId))!;
  const session = await sessions.create({ contactHash: hashOf(owner.email), email: owner.email });
  await sessions.setActive(session, businessId);
  const board = await service.dashboard(session, caller, { range: "30d" });
  const tenant = analytics.tenant(businessId);
  const foot = await loadSource(tenant, await tenant.profile(), "foot_traffic", { from: addDays(board.range.to, -120), to: board.range.to, now: clock });
  const reviews = await loadSource(tenant, await tenant.profile(), "reviews", { from: board.range.from, to: board.range.to, now: clock });
  return buildFacts(board, weekdayFacts(foot, clock), { awaitingReview: false, reviews: reviews.rows });
}

describe("the rules writer", () => {
  it("obeys the same no-invented-numbers rule as a model, whatever is missing", async () => {
    const full = await Promise.all(DEMO_OWNERS.flatMap((o) => o.businesses).map(contextFor));
    const bare: FactContext = {
      ...full[0],
      quiet: null,
      reviewToAnswer: null,
      facts: [...full[0].facts.filter((f) => f.id === "sources_connected"), { id: "missing_sources", label: "Not connected", value: "sales" }],
      missing: ["pos"],
    };
    const happy: FactContext = { ...full[0], reviewToAnswer: { rating: 5, text: "Lovely", date: "2026-12-01" } };
    const upset: FactContext = { ...full[0], reviewToAnswer: { rating: 1, text: "Cold coffee", date: "2026-12-01" } };
    const without = (...drop: string[]) => ({ ...full[0], facts: full[0].facts.filter((f) => !drop.some((d) => f.id.startsWith(d))) });
    for (const context of [...full, bare, happy, upset, without("slow_", "rising_"), without("slow_", "rising_", "visits_", "top_"), without("low_", "top_")]) {
      const ids = new Set(context.facts.map((f) => f.id));
      const plan = rulesPlan(context, availableActions(context, "2026-12-03"));
      const written = rulesWrite(plan, context);
      for (const text of [written.headline, ...written.insights.map((i) => i.text), ...Object.values(written.summaries)]) {
        expect(claimProblem(text!, ids, true), text).toBeNull();
      }
    }
  });
});
