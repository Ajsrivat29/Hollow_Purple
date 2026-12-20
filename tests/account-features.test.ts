import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RECENT_SIGN_IN_MINUTES, RESEND_COOLDOWN_SECONDS } from "@/lib/account/api";
import { createUsers } from "@/lib/server/account/users";
import { approveClaim, listClaims, releaseClaim } from "@/lib/server/account/claims";
import { countVisit, createInsights, type Insights } from "@/lib/server/account/insights";
import { dayInNewJersey, endOfDayInNewJersey, publicPromotions } from "@/lib/server/account/promotions";
import { createAccountService, type AccountService } from "@/lib/server/account/service";
import { createAccountSessions, type AccountSessions } from "@/lib/server/account/session";
import { loadServerEnv, resetServerEnvCache } from "@/lib/server/env";
import { MailError, type Mailer, type MailMessage } from "@/lib/server/mail/mailer";
import { getActiveOffers } from "@/lib/server/offers";
import { HttpError } from "@/lib/server/sites/http";
import { createLimiter, POLICIES, type Limiter } from "@/lib/server/sites/limits";
import { createOtpService, MAX_ATTEMPTS } from "@/lib/server/sites/otp";
import { createSitesService, type Caller, type SitesService } from "@/lib/server/sites/service";
import { emptySession, type OwnerSession } from "@/lib/server/sites/session";
import { createSiteStore, type SiteStore } from "@/lib/server/sites/store";
import { promotionInputSchema, type PromotionInput, type SiteDraft } from "@/lib/sites/schemas";
import { facts, goodCopy } from "./helpers/site-fixtures";

vi.mock("server-only", () => ({}));

const SECRET = "feature-test-secret-".repeat(3);
const CLAIM_CODE = "111111";
const ALICE = "alice@alpha.example";
const BOB = "bob@bravo.example";
const ALICE_NEW = "alice@newshop.example";
const ALPHA = "demo-alpha-bakery";
const ALPHA_TWO = "demo-alpha-annex";
const BRAVO = "demo-bravo-barbers";
const BROWSER = "Mozilla/5.0 (Macintosh) Safari/605.1";

let dir: string;
let clock: number;
let store: SiteStore;
let limiter: Limiter;
let sites: SitesService;
let sessions: AccountSessions;
let account: AccountService;
let insights: Insights;
let mail: MailMessage[];
let logs: string[];
let issued: string[];
let mailFails: boolean;

function build(options: { claimReview?: boolean } = {}) {
  const now = () => clock;
  limiter = createLimiter(now);
  sites = createSitesService({
    store,
    limiter,
    otp: createOtpService({ secret: SECRET, sender: { async send() {} }, now, generate: () => CLAIM_CODE }),
    ai: () => {
      throw new Error("no AI in these tests");
    },
    now: () => new Date(clock),
    claimReview: options.claimReview ?? false,
    note: (line) => logs.push(line),
  });
  sessions = createAccountSessions({ dir: path.join(dir, "account-sessions"), secret: SECRET, now });
  insights = createInsights({ dir: path.join(dir, "insights"), now });
  const mailer: Mailer = {
    provider: "console",
    async send(message) {
      if (mailFails) throw new MailError("EAUTH");
      mail.push(message);
    },
  };
  account = createAccountService({
    store,
    limiter,
    otp: createOtpService({
      secret: SECRET,
      sender: null,
      now,
      generate: () => {
        const code = String(600_000 + issued.length * 7);
        issued.push(code);
        return code;
      },
    }),
    sessions,
    users: createUsers({ dir: path.join(dir, "users"), secret: SECRET, now }),
    mailer,
    claimReview: options.claimReview ?? false,
    insights,
    now,
    log: (line) => logs.push(line),
  });
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "essex-features-"));
  store = createSiteStore(dir);
  clock = Date.parse("2026-12-03T17:00:00Z");
  mail = [];
  logs = [];
  issued = [];
  mailFails = false;
  build();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  resetServerEnvCache();
  await rm(dir, { recursive: true, force: true });
});

const from = (ip = "2.2.2.2") => ({ ip });
const rejects = async (p: Promise<unknown>) => (await p.then(() => null, (e) => e)) as HttpError;
const seconds = (n: number) => {
  clock += n * 1000;
};
const pastCooldown = () => seconds(RESEND_COOLDOWN_SECONDS + 1);

async function register(businessId: string, email: string) {
  const anon: Caller = { ip: `10.0.${email.length}.${businessId.length}`, session: emptySession() };
  await sites.requestCode(anon, { businessId, contact: email });
  const done = await sites.confirmCode(anon, { businessId, contact: email, code: CLAIM_CODE });
  pastCooldown();
  return done;
}

async function signIn(email: string, ip = "2.2.2.2") {
  const { deliver } = await account.requestCode(from(ip), { email });
  await deliver();
  const code = mail.at(-1)!.text.match(/\d{6}/)![0];
  pastCooldown();
  return account.verifyCode(from(ip), { email, code });
}

const promo = (businessId: string, extra: Record<string, unknown> = {}): PromotionInput =>
  promotionInputSchema.parse({ businessId, title: "Free cookie", description: "With any loaf.", endsOn: "2026-12-31", ...extra });

const builderCaller = async (token: string): Promise<Caller> => ({
  ip: "2.2.2.2",
  session: emptySession(),
  accountHash: (await sessions.get(token))?.contactHash ?? null,
});

async function saveDraft(businessId: string) {
  const f = facts({ photos: [] });
  const stamp = new Date(clock).toISOString();
  const draft: SiteDraft = { version: 1, facts: f, copy: goodCopy(f), generatedAt: stamp, updatedAt: stamp, issues: [], needsOwnerAttention: false };
  await store.putDraft(businessId, draft);
}

/* ─────────────────────────────── promotions ──────────────────────────── */

describe("owner promotions", () => {
  it("are added, changed and removed, and show on the listing", async () => {
    await register(ALPHA, ALICE);
    const { token } = await signIn(ALICE);
    let view = await account.savePromotion(from(), token, promo(ALPHA, { code: "COOKIE" }));
    const [added] = view.businesses[0].promotions;
    expect(added).toMatchObject({ title: "Free cookie", code: "COOKIE", endsOn: "2026-12-31", expiresAt: "2027-01-01T04:59:59.000Z", running: true });
    const shown = publicPromotions((await store.get(ALPHA))!, { claimReview: false, now: clock });
    expect(shown).toEqual([{ title: "Free cookie", description: "With any loaf.", code: "COOKIE", expiresAt: added.expiresAt, fromOwner: true }]);

    view = await account.savePromotion(from(), token, promo(ALPHA, { id: added.id, title: "Two free cookies" }));
    expect(view.businesses[0].promotions).toEqual([expect.objectContaining({ id: added.id, title: "Two free cookies" })]);
    expect(view.businesses[0].promotions[0].code).toBeUndefined();

    view = await account.removePromotion(from(), token, { businessId: ALPHA, id: added.id });
    expect(view.businesses[0].promotions).toEqual([]);
  });

  it("reach the directory's offers", async () => {
    await register(ALPHA, ALICE);
    const { token } = await signIn(ALICE);
    await account.savePromotion(from(), token, promo(ALPHA, { endsOn: dayInNewJersey(new Date()), title: "Today only" }));
    // The directory reads the real clock, so give it a promotion that is running now.
    await store.update(ALPHA, (r) => ({ ...r, promotions: r.promotions.map((p) => ({ ...p, expiresAt: new Date(Date.now() + 3_600_000).toISOString() })) }));
    vi.stubEnv("SITES_DATA_DIR", dir);
    resetServerEnvCache();
    const offerFor = await getActiveOffers();
    expect(offerFor(ALPHA)).toEqual([expect.objectContaining({ title: "Today only", fromOwner: true })]);
    expect(offerFor(BRAVO)).toEqual([]);
  });

  it("can only be changed by the business's own owner", async () => {
    await register(ALPHA, ALICE);
    await register(BRAVO, BOB);
    const alice = await signIn(ALICE);
    const bob = await signIn(BOB, "3.3.3.3");
    const bobs = (await account.savePromotion(from(), bob.token, promo(BRAVO, { title: "Bob's deal" }))).businesses[0].promotions[0];

    for (const attempt of [
      () => account.savePromotion(from(), alice.token, promo(BRAVO, { title: "Hijacked" })),
      () => account.savePromotion(from(), alice.token, promo(BRAVO, { id: bobs.id, title: "Hijacked" })),
      () => account.removePromotion(from(), alice.token, { businessId: BRAVO, id: bobs.id }),
      () => account.savePromotion(from(), alice.token, promo("demo-never-claimed")),
    ]) {
      expect(await rejects(attempt())).toMatchObject({ status: 404, message: "That business isn't in your account." });
    }
    // Another business's promotion id means nothing on your own.
    expect(await rejects(account.savePromotion(from(), alice.token, promo(ALPHA, { id: bobs.id })))).toMatchObject({ status: 404 });
    await account.removePromotion(from(), alice.token, { businessId: ALPHA, id: bobs.id });
    expect((await store.get(BRAVO))!.promotions).toEqual([expect.objectContaining({ title: "Bob's deal" })]);
    expect(logs.some((l) => l.includes("event=denied"))).toBe(true);
  });

  it("need a session", async () => {
    await register(ALPHA, ALICE);
    for (const token of [undefined, "x".repeat(43)]) {
      expect(await rejects(account.savePromotion(from(), token, promo(ALPHA)))).toMatchObject({ status: 401 });
      expect(await rejects(account.removePromotion(from(), token, { businessId: ALPHA, id: "0".repeat(16) }))).toMatchObject({ status: 401 });
    }
  });

  it("run three at a time, with ended ones making room", async () => {
    await register(ALPHA, ALICE);
    const { token } = await signIn(ALICE);
    for (const title of ["One", "Two", "Three"]) await account.savePromotion(from(), token, promo(ALPHA, { title, endsOn: "2026-12-04" }));
    expect(await rejects(account.savePromotion(from(), token, promo(ALPHA, { title: "Four" })))).toMatchObject({ status: 409 });
    seconds(3 * 86_400);
    const view = await account.savePromotion(from(), token, promo(ALPHA, { title: "Four" }));
    expect(view.businesses[0].promotions.filter((p) => p.running).map((p) => p.title)).toEqual(["Four"]);
    expect(publicPromotions((await store.get(ALPHA))!, { claimReview: false, now: clock }).map((o) => o.title)).toEqual(["Four"]);
    for (let i = 0; i < 14; i++) {
      const made = await account.savePromotion(from(), token, promo(ALPHA, { title: `Extra ${i}` }));
      const extra = made.businesses[0].promotions.find((p) => p.title === `Extra ${i}`)!;
      await store.update(ALPHA, (r) => ({ ...r, promotions: r.promotions.map((p) => (p.id === extra.id ? { ...p, expiresAt: new Date(clock - 1).toISOString() } : p)) }));
    }
    expect((await store.get(ALPHA))!.promotions.length).toBeLessThanOrEqual(11);
  });

  it("refuse past, impossible and far-off dates, links and oversized text", async () => {
    await register(ALPHA, ALICE);
    const { token } = await signIn(ALICE);
    for (const endsOn of ["2026-12-02", "2027-02-30", "2029-01-01"]) {
      expect(await rejects(account.savePromotion(from(), token, promo(ALPHA, { endsOn })))).toMatchObject({ status: 422 });
    }
    const base = { businessId: ALPHA, title: "Deal", description: "Details.", endsOn: "2026-12-31" };
    for (const bad of [
      { title: "See https://elsewhere.example" },
      { description: "Visit www.elsewhere.example today" },
      { title: "x".repeat(61) },
      { title: "   " },
      { code: "BAD CODE<" },
      { id: "../../etc" },
      { businessId: "../up" },
      { endsOn: "tomorrow" },
    ]) {
      expect(promotionInputSchema.safeParse({ ...base, ...bad }).success).toBe(false);
    }
    expect(promotionInputSchema.parse({ ...base, title: "  Half\u0007 price \n today ", code: "  " })).toMatchObject({ title: "Half price today" });
  });

  it("know when a New Jersey day ends, summer and winter", () => {
    expect(endOfDayInNewJersey("2026-07-04")).toBe("2026-07-05T03:59:59.000Z");
    expect(endOfDayInNewJersey("2026-12-25")).toBe("2026-12-26T04:59:59.000Z");
    expect(endOfDayInNewJersey("2026-03-08")).toBe("2026-03-09T03:59:59.000Z");
    expect(endOfDayInNewJersey("2026-11-01")).toBe("2026-11-02T04:59:59.000Z");
    expect(endOfDayInNewJersey("2026-02-30")).toBeNull();
  });
});

/* ────────────────────────────── claim review ─────────────────────────── */

describe("claim review", () => {
  beforeEach(() => build({ claimReview: true }));

  it("holds back publishing and promotions until an operator approves", async () => {
    const claimed = await register(ALPHA, ALICE);
    expect(claimed.site.awaitingReview).toBe(true);
    expect(logs.some((l) => l.includes("[claims] waiting for review: demo-alpha-bakery"))).toBe(true);
    await saveDraft(ALPHA);
    const { token } = await signIn(ALICE);
    const view = await account.savePromotion(from(), token, promo(ALPHA));
    expect(view.businesses[0]).toMatchObject({ awaitingReview: true, promotions: [expect.anything()] });
    expect(publicPromotions((await store.get(ALPHA))!, { claimReview: true, now: clock })).toEqual([]);
    expect(await rejects(sites.publish(await builderCaller(token), { businessId: ALPHA }))).toMatchObject({ status: 403, code: "REVIEW_PENDING" });

    await approveClaim(store, ALPHA, new Date(clock));
    expect(publicPromotions((await store.get(ALPHA))!, { claimReview: true, now: clock })).toHaveLength(1);
    const published = await sites.publish(await builderCaller(token), { businessId: ALPHA });
    expect(published.site).toMatchObject({ status: "published", awaitingReview: false });
  });

  it("keeps an approval for the same owner only", async () => {
    await register(ALPHA, ALICE);
    await approveClaim(store, ALPHA, new Date(clock));
    // A claim that was set up for an owner who hasn't signed in yet can still be confirmed by them.
    await store.update(ALPHA, (r) => ({ ...r, ownerActivatedAt: null }));
    expect((await register(ALPHA, ALICE)).site.awaitingReview).toBe(false);
    await releaseClaim(store, ALPHA, undefined, new Date(clock));
    expect((await register(ALPHA, BOB)).site.awaitingReview).toBe(true);
  });

  it("lists claims, waiting ones first", async () => {
    await register(ALPHA, ALICE);
    await register(BRAVO, BOB);
    await approveClaim(store, ALPHA, new Date(clock));
    const rows = await listClaims(store);
    expect(rows.map((r) => [r.businessId, r.approved])).toEqual([
      [BRAVO, false],
      [ALPHA, true],
    ]);
    expect(JSON.stringify(rows)).not.toContain(BOB);
    await expect(approveClaim(store, "demo-nobody")).rejects.toThrow("Nobody has claimed");
  });

  it("releasing a claim removes everything the claimant made and lets the right person claim", async () => {
    await register(ALPHA, BOB); // the wrong person got there first
    await saveDraft(ALPHA);
    await approveClaim(store, ALPHA, new Date(clock));
    const squatter = await signIn(BOB);
    await account.savePromotion(from(), squatter.token, promo(ALPHA));
    const { url } = await sites.publish(await builderCaller(squatter.token), { businessId: ALPHA });
    const slug = url.split("/").pop()!;
    await insights.record(ALPHA, "listing", BROWSER);

    await releaseClaim(store, ALPHA, insights, new Date(clock));
    expect((await sites.servePage(slug)).status).toBe(404);
    expect(await store.getHtml(slug)).toBeNull();
    expect(await store.getDraft(ALPHA)).toBeNull();
    expect(await store.get(ALPHA)).toMatchObject({ claimedBy: null, approvedAt: null, promotions: [], siteSlug: null });
    expect(await insights.summary(ALPHA)).toMatchObject({ listingViews: 0 });
    expect(await account.current(from(), squatter.token)).toBeNull();

    await register(ALPHA, ALICE);
    expect((await signIn(ALICE)).account.businesses[0]).toMatchObject({ businessId: ALPHA, promotions: [], awaitingReview: true });
  });

  it("is on by default in production and off in development", () => {
    const claimReview = (vars: Record<string, string>) => {
      const result = loadServerEnv(vars);
      if (!result.ok) throw new Error(result.problems.join("; "));
      return result.env.claimReview;
    };
    const production = { NODE_ENV: "production", SESSION_SECRET: "s".repeat(40), APP_URL: "https://essex.example", SITES_DATA_DIR: "/var/data/essex" };
    expect(claimReview({})).toBe(false);
    expect(claimReview(production)).toBe(true);
    expect(claimReview({ ...production, CLAIM_REVIEW: "off" })).toBe(false);
    expect(claimReview({ CLAIM_REVIEW: "required" })).toBe(true);
    expect(loadServerEnv({ CLAIM_REVIEW: "maybe" }).ok).toBe(false);
  });
});

/* ───────────────────────────── visitor insights ──────────────────────── */

describe("visitor insights", () => {
  const visit = (businessId: string, extra: { userAgent?: string | null; accountToken?: string; ownerSession?: OwnerSession; kind?: "listing" | "website" } = {}) =>
    countVisit(
      { store, insights, sessions, now: () => clock },
      { businessId, kind: extra.kind ?? "listing", userAgent: extra.userAgent === undefined ? BROWSER : extra.userAgent, accountToken: extra.accountToken, ownerSession: extra.ownerSession ?? emptySession() },
    );

  it("counts visits to claimed businesses over the last 30 days, and shows them to the owner", async () => {
    await register(ALPHA, ALICE);
    await visit(ALPHA);
    seconds(31 * 86_400);
    await visit(ALPHA);
    await visit(ALPHA);
    await visit(ALPHA, { kind: "website" });
    const { account: view } = await signIn(ALICE);
    expect(view.businesses[0].insights).toEqual({ days: 30, listingViews: 2, websiteViews: 1 });
  });

  it("leaves out programs, unclaimed businesses and the owner's own visits", async () => {
    const claimed = await register(ALPHA, ALICE);
    const { token } = await signIn(ALICE);
    await visit(ALPHA, { userAgent: "Googlebot/2.1" });
    await visit(ALPHA, { userAgent: "curl/8.1" });
    await visit(ALPHA, { userAgent: null });
    await visit(ALPHA, { accountToken: token });
    await visit(ALPHA, { ownerSession: claimed.session });
    await visit("demo-never-claimed");
    await visit("../../escape");
    expect(await insights.summary(ALPHA)).toMatchObject({ listingViews: 0, websiteViews: 0 });
    expect(await readdir(path.join(dir, "insights")).catch(() => [])).toEqual([]);
  });

  it("loses no visit when many arrive at once, and keeps nothing about the visitor", async () => {
    await register(ALPHA, ALICE);
    await Promise.all(Array.from({ length: 40 }, () => visit(ALPHA)));
    expect(await insights.summary(ALPHA)).toMatchObject({ listingViews: 40 });
    const saved = await readFile(path.join(dir, "insights", `${ALPHA}.json`), "utf8");
    expect(JSON.parse(saved)).toEqual({ days: { "2026-12-03": { listing: 40, website: 0 } } });
  });
});

/* ───────────────────────────── changing the email ────────────────────── */

describe("changing the owner email", () => {
  async function askChange(token: string, email = ALICE_NEW, ip = "2.2.2.2") {
    await account.requestEmailChange(from(ip), token, { email });
    return mail.at(-1)!.text.match(/\d{6}/)![0];
  }

  it("moves every business to the new email and signs the old one out everywhere", async () => {
    const claimed = await register(ALPHA, ALICE);
    await register(ALPHA_TWO, ALICE);
    await register(BRAVO, BOB);
    const elsewhere = await signIn(ALICE, "4.4.4.4");
    const here = await signIn(ALICE);

    const code = await askChange(here.token);
    expect(mail.at(-1)).toMatchObject({ to: ALICE_NEW, subject: "Your Essex Local email change code" });
    const moved = await account.confirmEmailChange(from(), here.token, { email: ALICE_NEW, code });
    expect(moved.account.email).toBe(ALICE_NEW);
    expect(moved.account.choices.map((b) => b.businessId)).toEqual([ALPHA_TWO, ALPHA]);
    await moved.notify();
    expect(mail.at(-1)).toMatchObject({ to: ALICE, subject: "Your Essex Local owner email was changed" });

    for (const old of [here.token, elsewhere.token]) expect(await account.current(from(), old)).toBeNull();
    // The old browser's listing claim stops working too.
    expect(await rejects(sites.getState({ ip: "9.9.9.9", session: claimed.session }, ALPHA))).toMatchObject({ status: 401 });
    pastCooldown();
    // The old address still signs in to its own account, which now holds no business.
    expect((await signIn(ALICE, "6.6.6.6")).account).toMatchObject({ role: "user", choices: [], businesses: [] });
    pastCooldown();
    expect((await signIn(ALICE_NEW)).account.choices).toHaveLength(2);
    expect((await signIn(BOB, "3.3.3.3")).account.businesses.map((b) => b.businessId)).toEqual([BRAVO]);
    expect(logs.join("\n")).not.toContain("@");
  });

  it("needs a recent sign-in", async () => {
    await register(ALPHA, ALICE);
    const { token } = await signIn(ALICE);
    const code = await askChange(token);
    seconds(RECENT_SIGN_IN_MINUTES * 60 + 1);
    expect(await rejects(account.confirmEmailChange(from(), token, { email: ALICE_NEW, code }))).toMatchObject({ status: 403, code: "REAUTH_REQUIRED" });
    expect(await rejects(account.requestEmailChange(from(), token, { email: ALICE_NEW }))).toMatchObject({ status: 403, code: "REAUTH_REQUIRED" });
    expect((await account.current(from(), token))?.email).toBe(ALICE);
  });

  it("needs a session and a different address", async () => {
    await register(ALPHA, ALICE);
    expect(await rejects(account.requestEmailChange(from(), undefined, { email: ALICE_NEW }))).toMatchObject({ status: 401 });
    const { token } = await signIn(ALICE);
    expect(await rejects(account.requestEmailChange(from(), token, { email: ALICE.toUpperCase() }))).toMatchObject({ status: 422 });
  });

  it("accepts only the code sent for this account's change, and locks after wrong guesses", async () => {
    await register(ALPHA, ALICE);
    await register(BRAVO, BOB);
    const alice = await signIn(ALICE);
    const bob = await signIn(BOB, "3.3.3.3");
    const alices = await askChange(alice.token);
    pastCooldown();
    const bobs = await askChange(bob.token, ALICE_NEW, "3.3.3.3");
    // Bob's code for the same new address does nothing for Alice, nor does a sign-in code for it.
    expect(await rejects(account.confirmEmailChange(from(), alice.token, { email: ALICE_NEW, code: bobs }))).toMatchObject({ code: "CODE_INCORRECT" });
    pastCooldown();
    await account.requestCode(from(), { email: ALICE_NEW });
    expect(await rejects(account.confirmEmailChange(from(), alice.token, { email: ALICE_NEW, code: issued.at(-1)! }))).toMatchObject({ code: "CODE_INCORRECT" });
    for (let i = 2; i < MAX_ATTEMPTS - 1; i++) await rejects(account.confirmEmailChange(from(), alice.token, { email: ALICE_NEW, code: "000000" }));
    await rejects(account.confirmEmailChange(from(), alice.token, { email: ALICE_NEW, code: "000000" }));
    expect(await rejects(account.confirmEmailChange(from(), alice.token, { email: ALICE_NEW, code: alices }))).toMatchObject({ code: "CODE_LOCKED" });
    expect((await store.get(ALPHA))!.claimedBy!.masked).toContain("@alpha.example");
  });

  it("limits how often it can be asked", async () => {
    await register(ALPHA, ALICE);
    const { token } = await signIn(ALICE);
    await askChange(token);
    expect(await rejects(account.requestEmailChange(from(), token, { email: ALICE_NEW }))).toMatchObject({ status: 429 });
    let last: HttpError | null = null;
    for (let i = 0; i < POLICIES.accountEmailChange.max; i++) {
      last = await rejects(account.requestEmailChange(from(), token, { email: `try${i}@elsewhere.example` }));
    }
    expect(last).toMatchObject({ status: 429 });
  });

  it("says so when the code can't be sent, and changes nothing", async () => {
    await register(ALPHA, ALICE);
    const { token } = await signIn(ALICE);
    mailFails = true;
    expect(await rejects(account.requestEmailChange(from(), token, { email: ALICE_NEW }))).toMatchObject({ status: 502 });
    expect((await account.current(from(), token))?.email).toBe(ALICE);
  });
});

/* ─────────────────────── state that survives a restart ───────────────── */

describe("codes and limits survive a restart", () => {
  const contact = { channel: "email" as const, value: ALICE, masked: "a***@alpha.example" };
  const otpAt = (file: string) => createOtpService({ secret: SECRET, sender: null, now: () => clock, file, generate: () => "482913" });

  it("keeps a pending code and the guesses already used", async () => {
    const file = path.join(dir, "state", "codes.json");
    const first = otpAt(file);
    first.issue("account", contact);
    for (let i = 0; i < MAX_ATTEMPTS - 1; i++) first.check("account", contact, "000000");
    const saved = await readFile(file, "utf8");
    expect(saved).not.toContain("482913");
    expect(saved).not.toContain("alpha.example");

    const restarted = otpAt(file);
    expect(restarted.check("account", contact, "000000")).toEqual({ status: "locked", justNow: true });
    expect(otpAt(file).check("account", contact, "482913")).toEqual({ status: "locked", justNow: false });
    otpAt(file).issue("account", contact);
    expect(otpAt(file).check("account", contact, "482913")).toEqual({ status: "ok" });
    expect(otpAt(file).check("account", contact, "482913")).toEqual({ status: "expired" });
  });

  it("keeps rate limit counts without writing who they are about", async () => {
    const persist = { file: path.join(dir, "state", "limits.json"), secret: SECRET, delayMs: 5 };
    const first = createLimiter(() => clock, persist);
    const key = "acct:send:ip:203.0.113.9";
    expect(first.check(key, POLICIES.accountSendCooldown)).toEqual({ ok: true });
    first.flush();
    expect(await readFile(persist.file, "utf8")).not.toContain("203.0.113.9");
    expect(createLimiter(() => clock, persist).check(key, POLICIES.accountSendCooldown)).toMatchObject({ ok: false });
    seconds(2 * 86_400);
    expect(createLimiter(() => clock, persist).check(key, POLICIES.accountSendCooldown)).toEqual({ ok: true });
  });

  it("writes by itself shortly after a burst", async () => {
    const persist = { file: path.join(dir, "state", "burst.json"), secret: SECRET, delayMs: 5 };
    createLimiter(() => clock, persist).check("a", POLICIES.save);
    await vi.waitFor(async () => expect(await readFile(persist.file, "utf8")).toContain("["));
  });

  it("starts empty if a state file is damaged", async () => {
    await mkdir(path.join(dir, "state"), { recursive: true });
    const file = path.join(dir, "state", "bad.json");
    await writeFile(file, "{not json");
    expect(otpAt(file).check("account", contact, "482913")).toEqual({ status: "expired" });
    expect(createLimiter(() => clock, { file, secret: SECRET }).check("a", POLICIES.save)).toEqual({ ok: true });
  });
});
