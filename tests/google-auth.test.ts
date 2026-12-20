/**
 * "Continue with Google": what makes a token acceptable, who becomes an owner,
 * and that no owner can reach another's business through any door.
 */
import { createSign, generateKeyPairSync } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { releaseClaim } from "@/lib/server/account/claims";
import { createAccountService, type AccountService } from "@/lib/server/account/service";
import { createAccountSessions, type AccountSessions } from "@/lib/server/account/session";
import { createUsers } from "@/lib/server/account/users";
import { DEMO_OWNERS, seedDemo } from "@/lib/server/analytics/seed";
import { createAnalyticsService, type AnalyticsService } from "@/lib/server/analytics/service";
import { createAnalyticsStore } from "@/lib/server/analytics/store";
import { createGoogleClient, GoogleSignInError, newFlow, newNonce, openFlow, openTapNonce, sealFlow, sealTapNonce, TAP_TTL_SECONDS, tapCookie, type GoogleIdentity } from "@/lib/server/auth/google";
import { landingFor } from "@/lib/account/landing";
import { loadServerEnv } from "@/lib/server/env";
import type { MailMessage } from "@/lib/server/mail/mailer";
import type { HttpError } from "@/lib/server/sites/http";
import { createLimiter, POLICIES } from "@/lib/server/sites/limits";
import { createOtpService, normalizeContact } from "@/lib/server/sites/otp";
import { createSitesService, type Caller, type SitesService } from "@/lib/server/sites/service";
import { emptySession } from "@/lib/server/sites/session";
import { createSiteStore, type SiteStore } from "@/lib/server/sites/store";
import { promotionInputSchema } from "@/lib/sites/schemas";
import { facts } from "./helpers/site-fixtures";

const SECRET = "google-test-secret-".repeat(3);
const CLIENT = { clientId: "client-123.apps.googleusercontent.com", clientSecret: "client-secret-value", appUrl: undefined, oidcBaseUrl: undefined };
const [MARIA, SAM] = DEMO_OWNERS;
const [BAKERY, CAFE] = MARIA.businesses;
const SALON = SAM.businesses[0];

/* ─────────────────────────────── the token ───────────────────────────── */

const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const strangers = generateKeyPairSync("rsa", { modulusLength: 2048 });
const NOW = Date.parse("2026-12-04T12:00:00Z");
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");

function idToken(claims: Record<string, unknown> = {}, opts: { key?: typeof keys; alg?: string; kid?: string } = {}) {
  const head = b64({ alg: opts.alg ?? "RS256", kid: opts.kid ?? "k1", typ: "JWT" });
  const body = b64({
    iss: "https://accounts.google.com",
    aud: CLIENT.clientId,
    sub: "google-sub-1",
    exp: NOW / 1000 + 3600,
    iat: NOW / 1000,
    nonce: "the-nonce",
    email: "Pat.Person@Gmail.com",
    email_verified: true,
    name: "Pat Person",
    ...claims,
  });
  const signature = opts.alg === "none" ? "" : createSign("RSA-SHA256").update(`${head}.${body}`).sign((opts.key ?? keys).privateKey).toString("base64url");
  return `${head}.${body}.${signature}`;
}

const fetchKeys = (async () => Response.json({ keys: [{ ...keys.publicKey.export({ format: "jwk" }), kid: "k1" }] })) as unknown as typeof fetch;
const google = createGoogleClient(CLIENT, { fetchImpl: fetchKeys, now: () => NOW });
const reason = async (p: Promise<unknown>) => (await p.then(() => null, (e) => e as GoogleSignInError))?.reason;

describe("checking Google's ID token", () => {
  it("accepts a good one and reads the email from it, lowercased", async () => {
    await expect(google.verifyIdToken(idToken(), "the-nonce")).resolves.toEqual({ sub: "google-sub-1", email: "pat.person@gmail.com", name: "Pat Person", authoritative: true });
  });

  it("rejects an unverified email", async () => {
    for (const email_verified of [false, "false", "true", undefined]) {
      expect(await reason(google.verifyIdToken(idToken({ email_verified }), "the-nonce"))).toBe("unverified_email");
    }
  });

  it.each([
    ["signed by someone else", idToken({}, { key: strangers }), "bad_signature"],
    ["with no signature", idToken({}, { alg: "none" }), "bad_signature"],
    ["with an unknown key", idToken({}, { kid: "k9" }), "bad_signature"],
    ["from another issuer", idToken({ iss: "https://evil.example" }), "wrong_issuer"],
    ["meant for another app", idToken({ aud: "someone-else" }), "wrong_audience"],
    ["shared with another app", idToken({ aud: [CLIENT.clientId, "other"] }), "wrong_audience"],
    ["that has expired", idToken({ exp: NOW / 1000 - 3600 }), "expired"],
    ["from the future", idToken({ iat: NOW / 1000 + 3600 }), "expired"],
    ["with another attempt's nonce", idToken({ nonce: "other" }), "bad_nonce"],
    ["that isn't a token", "nonsense", "bad_token"],
  ])("rejects a token %s", async (_what, token, why) => {
    expect(await reason(google.verifyIdToken(token, "the-nonce"))).toBe(why);
  });

  it("rejects a token whose claims were edited after signing", async () => {
    const [head, , signature] = idToken().split(".");
    const swapped = idToken({ email: "boss@gmail.com" }).split(".")[1];
    expect(await reason(google.verifyIdToken(`${head}.${swapped}.${signature}`, "the-nonce"))).toBe("bad_signature");
  });

  it("knows which mailboxes Google actually runs", async () => {
    const check = (claims: Record<string, unknown>) => google.verifyIdToken(idToken(claims), "the-nonce").then((i) => i.authoritative);
    expect(await check({ email: "a@gmail.com" })).toBe(true);
    expect(await check({ email: "a@shop.example", hd: "shop.example" })).toBe(true);
    expect(await check({ email: "a@yahoo.com" })).toBe(false);
    expect(await check({ email: "a@gmail.com.evil.example" })).toBe(false);
  });

  it("sends PKCE, state and nonce, and swaps the code with the secret and verifier", async () => {
    const flow = newFlow();
    const url = new URL(google.authorizeUrl(flow, "http://localhost:3000/api/auth/google/callback"));
    expect(url.origin).toBe("https://accounts.google.com");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ response_type: "code", state: flow.state, nonce: flow.nonce, code_challenge_method: "S256", scope: "openid email profile" });
    expect(url.toString()).not.toContain(flow.verifier);
    expect(url.toString()).not.toContain(CLIENT.clientSecret);

    let sent = new URLSearchParams();
    const exchanging = createGoogleClient(CLIENT, {
      now: () => NOW,
      fetchImpl: (async (to: string, init?: RequestInit) => {
        if (!String(to).includes("/token")) return fetchKeys(to);
        sent = new URLSearchParams(String(init?.body));
        return Response.json({ id_token: idToken({ nonce: flow.nonce }) });
      }) as unknown as typeof fetch,
    });
    await expect(exchanging.signIn("one-time-code", flow, "http://x/cb")).resolves.toMatchObject({ sub: "google-sub-1" });
    expect(Object.fromEntries(sent)).toMatchObject({ code: "one-time-code", code_verifier: flow.verifier, client_secret: CLIENT.clientSecret, grant_type: "authorization_code" });
  });

  it("only accepts an answer to an attempt this browser started", () => {
    const flow = newFlow();
    const cookie = sealFlow(flow, SECRET, NOW);
    expect(openFlow(cookie, flow.state, SECRET, NOW)).toMatchObject({ nonce: flow.nonce });
    for (const attempt of [
      () => openFlow(undefined, flow.state, SECRET, NOW),
      () => openFlow(cookie, "other-state", SECRET, NOW),
      () => openFlow(cookie, null, SECRET, NOW),
      () => openFlow(`${cookie}x`, flow.state, SECRET, NOW),
      () => openFlow(cookie, flow.state, "x".repeat(40), NOW),
      () => openFlow(cookie, flow.state, SECRET, NOW + 11 * 60_000),
    ]) {
      expect(attempt).toThrow(GoogleSignInError);
    }
  });

  it("the settings are validated, and the test override can't reach production", () => {
    const base = { GOOGLE_OAUTH_CLIENT_ID: CLIENT.clientId, GOOGLE_OAUTH_CLIENT_SECRET: CLIENT.clientSecret };
    expect(loadServerEnv({}).ok && (loadServerEnv({}) as { env: { google: unknown } }).env.google).toBeNull();
    expect(loadServerEnv(base).ok).toBe(true);
    expect(loadServerEnv({ GOOGLE_OAUTH_CLIENT_ID: CLIENT.clientId }).ok).toBe(false);
    const production = { ...base, NODE_ENV: "production", SESSION_SECRET: SECRET, SITES_DATA_DIR: "/var/data/essex" };
    expect(loadServerEnv(production).ok).toBe(false); // needs APP_URL
    expect(loadServerEnv({ ...production, APP_URL: "https://essex.example" }).ok).toBe(true);
    expect(loadServerEnv({ ...production, APP_URL: "https://essex.example", GOOGLE_OIDC_BASE_URL: "http://127.0.0.1:4011" }).ok).toBe(false);
    expect(loadServerEnv({ ...base, GOOGLE_OIDC_BASE_URL: "https://evil.example" }).ok).toBe(false);
  });
});

/* ─────────────────────────────── who you become ──────────────────────── */

let dir: string;
let clock: number;
let store: SiteStore;
let sessions: AccountSessions;
let account: AccountService;
let analytics: AnalyticsService;
let sites: SitesService;
let mail: MailMessage[];
let logs: string[];

const from = (ip = "9.1.1.1") => ({ ip });
const rejects = async (p: Promise<unknown>) => (await p.then(() => null, (e) => e)) as HttpError;
const later = () => {
  clock += 61_000;
};
const identity = (email: string, sub = `sub-${email}`, over: Partial<GoogleIdentity> = {}): GoogleIdentity => ({ sub, email, name: "A Person", authoritative: true, ...over });
const withGoogle = (email: string, sub?: string, over?: Partial<GoogleIdentity>) => account.signInWithGoogle(from(), identity(email, sub, over));

async function withCode(email: string) {
  later();
  const before = mail.length;
  const { deliver } = await account.requestCode(from(), { email });
  await deliver();
  expect(mail.length).toBe(before + 1);
  return account.verifyCode(from(), { email, code: mail.at(-1)!.text.match(/\d{6}/)![0] });
}

const accountFiles = () => readdir(path.join(dir, "users")).then((f) => f.filter((n) => n.endsWith(".json")));

const builder = async (token: string): Promise<Caller> => {
  const session = await sessions.get(token);
  return { ip: "9.1.1.1", session: emptySession(), accountHash: session?.contactHash ?? null, accountActive: session?.active ?? null };
};

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "essex-google-"));
  clock = NOW;
  mail = [];
  logs = [];
  const now = () => clock;
  store = createSiteStore(dir);
  const limiter = createLimiter(now);
  const analyticsStore = createAnalyticsStore(path.join(dir, "analytics"));
  sessions = createAccountSessions({ dir: path.join(dir, "account-sessions"), secret: SECRET, now });
  account = createAccountService({
    store,
    limiter,
    otp: createOtpService({ secret: SECRET, sender: null, now }),
    sessions,
    users: createUsers({ dir: path.join(dir, "users"), secret: SECRET, now }),
    mailer: { provider: "console", send: async (m) => void mail.push(m) },
    analytics: analyticsStore,
    now,
    log: (line) => logs.push(line),
  });
  analytics = createAnalyticsService({ store, analytics: analyticsStore, sessions, account, limiter, secret: SECRET, ai: () => null, now, log: (line) => logs.push(line) });
  sites = createSitesService({
    store,
    limiter,
    otp: createOtpService({ secret: SECRET, sender: { async send() {} }, now }),
    ai: () => {
      throw new Error("no AI should be called");
    },
    now: () => new Date(clock),
    note: (line) => logs.push(line),
  });
  await seedDemo({ store, analytics: analyticsStore, secret: SECRET, now: clock });
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("One Tap's remembered nonce", () => {
  it("comes back only from our own unexpired cookie", () => {
    const nonce = newNonce();
    const cookie = sealTapNonce(nonce, "secret", NOW);
    expect(openTapNonce(cookie, "secret", NOW)).toBe(nonce);
    expect(openTapNonce(cookie, "another secret", NOW)).toBeNull();
    expect(openTapNonce(cookie, "secret", NOW + TAP_TTL_SECONDS * 1000 + 1)).toBeNull();
    expect(openTapNonce(`${Buffer.from(JSON.stringify({ nonce: "mine", exp: NOW + 1000 })).toString("base64url")}.${cookie.split(".")[1]}`, "secret", NOW)).toBeNull();
    for (const junk of [undefined, "", "nonsense", "a.b"]) expect(openTapNonce(junk, "secret", NOW)).toBeNull();
  });

  it("is kept in a cookie scripts can't read", () => {
    expect(tapCookie("v", true)).toBe(`el_google_tap=v; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=${TAP_TTL_SECONDS}; Secure`);
  });

  it("asks Google for its own script unless a test stands in", () => {
    expect(google.oneTapScript).toBe("https://accounts.google.com/gsi/client");
  });
});

describe("where signing in lands", () => {
  const shop = { businessId: "a" } as never;
  it("sends an owner to their analytics, and everyone else to their dashboard", () => {
    expect(landingFor({ role: "owner", businesses: [shop], confirmByCode: false })).toBe("/dashboard");
    expect(landingFor({ role: "owner", businesses: [], confirmByCode: false })).toBe("/account");
    expect(landingFor({ role: "user", businesses: [], confirmByCode: false })).toBe("/account");
    expect(landingFor({ role: "user", businesses: [], confirmByCode: true })).toBe("/account?google=confirm");
  });
});

describe("who a Google sign-in becomes", () => {
  it("a new Google account becomes a user, with no dashboard and no analytics", async () => {
    const { token, account: view } = await withGoogle("newcomer@gmail.com");
    expect(view).toMatchObject({ role: "user", name: "A Person", choices: [], businesses: [], confirmByCode: false });
    expect(await accountFiles()).toHaveLength(1);
    expect(await rejects(analytics.dashboard(token, from(), {}))).toMatchObject({ status: 404 });
    expect(await rejects(account.savePromotion(from(), token, promo(BAKERY)))).toMatchObject({ status: 404 });
    expect(await rejects(account.requestEmailChange(from(), token, { email: "x@y.example" }))).toMatchObject({ status: 404 });
    expect(await rejects(sites.getState(await builder(token), BAKERY))).toMatchObject({ status: 404 });
  });

  it("later sign-ins find the same account by Google's id, even after the address changes", async () => {
    await withGoogle("first@gmail.com", "sub-A");
    const [file] = await accountFiles();
    const { id } = JSON.parse(await readFile(path.join(dir, "users", file), "utf8"));
    await withGoogle("renamed@gmail.com", "sub-A");
    const files = await accountFiles();
    expect(files).toHaveLength(1);
    expect(JSON.parse(await readFile(path.join(dir, "users", files[0]), "utf8")).id).toBe(id);
  });

  it("keeps no readable email, name or Google id on disk", async () => {
    await withGoogle("quiet@gmail.com", "sub-secret-123");
    const [file] = await accountFiles();
    const text = await readFile(path.join(dir, "users", file), "utf8");
    for (const secret of ["quiet@", "A Person", "sub-secret-123"]) expect(text + file).not.toContain(secret);
    expect(logs.join("\n")).not.toContain("quiet@");
  });

  it("a Google account matching a business email goes to that business, and activates it", async () => {
    const { account: view } = await withGoogle(SAM.email.toUpperCase());
    expect(view).toMatchObject({ role: "owner", choices: [{ businessId: SALON }] });
    expect(view.businesses.map((b) => b.businessId)).toEqual([SALON]);
    expect((await store.get(SALON))!.ownerActivatedAt).not.toBeNull();
    expect((await store.get(BAKERY))!.ownerActivatedAt).toBeNull();
  });

  it("two businesses with one email: a chooser of only those, then one dashboard", async () => {
    const { token, account: view } = await withGoogle(MARIA.email);
    expect(view.choices.map((c) => c.businessId).sort()).toEqual([BAKERY, CAFE].sort());
    expect(view.businesses).toEqual([]);
    expect(await rejects(analytics.dashboard(token, from(), {}))).toMatchObject({ status: 409, code: "CHOOSE_BUSINESS" });
    expect(await rejects(account.chooseBusiness(from(), token, { businessId: SALON }))).toMatchObject({ status: 404 });
    expect((await account.chooseBusiness(from(), token, { businessId: CAFE })).businesses.map((b) => b.businessId)).toEqual([CAFE]);
    expect((await analytics.dashboard(token, from(), {})).business.name).toBe("Juniper Lane Café");
  });

  it("the same email by Google and by email code is one account", async () => {
    await withGoogle("both@gmail.com");
    await withCode("both@gmail.com");
    expect(await accountFiles()).toHaveLength(1);
    // And the other way round, for an owner.
    await withCode(SAM.email);
    const google = await withGoogle(SAM.email);
    expect(google.account.role).toBe("owner");
    expect(await accountFiles()).toHaveLength(2);
  });

  it("a mailbox Google doesn't run stays a user until one email code confirms it", async () => {
    const first = await withGoogle(SAM.email, "sub-third-party", { authoritative: false });
    expect(first.account).toMatchObject({ role: "user", confirmByCode: true, choices: [] });
    expect(await rejects(analytics.dashboard(first.token, from(), {}))).toMatchObject({ status: 404 });
    expect(await rejects(sites.getState(await builder(first.token), SALON))).toMatchObject({ status: 404 });
    expect((await store.get(SALON))!.ownerActivatedAt).toBeNull();

    const confirmed = await withCode(SAM.email);
    expect(confirmed.account).toMatchObject({ role: "owner", confirmByCode: false });
    expect(await accountFiles()).toHaveLength(1);
  });

  it("a different Google account can't take over an address Google doesn't run", async () => {
    await withGoogle("a@shop.example", "sub-1", { authoritative: false });
    expect(await rejects(withGoogle("a@shop.example", "sub-2", { authoritative: false }))).toMatchObject({ status: 409 });
  });

  it("when Google's own address changes hands, the earlier holder's sessions end", async () => {
    const before = await withGoogle("desk@shop.example", "sub-old");
    await withGoogle("desk@shop.example", "sub-new");
    expect(await sessions.get(before.token)).toBeNull();
  });

  it("signing out ends the session on the server", async () => {
    const { token } = await withGoogle(SAM.email);
    await account.logout(from(), token);
    expect(await sessions.get(token)).toBeNull();
    expect(await account.current(from(), token)).toBeNull();
    expect(await rejects(analytics.dashboard(token, from(), {}))).toMatchObject({ status: 401 });
  });
});

function promo(businessId: string) {
  return promotionInputSchema.parse({ businessId, title: "Free cookie", description: "With any loaf.", endsOn: "2026-12-31" });
}

describe("owner A can't reach owner B", () => {
  it("gets 404 from every dashboard, analytics, site and agent door, changes nothing, and is logged", async () => {
    const { token } = await withGoogle(SAM.email);
    const before = JSON.stringify([await store.get(BAKERY), await store.getDraft(BAKERY)]);
    const caller = await builder(token);
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
    const doors: Record<string, () => Promise<unknown>> = {
      choose: () => account.chooseBusiness(from(), token, { businessId: BAKERY }),
      "save promotion": () => account.savePromotion(from(), token, promo(BAKERY)),
      "remove promotion": () => account.removePromotion(from(), token, { businessId: BAKERY, id: "0".repeat(16) }),
      dashboard: () => analytics.dashboard(token, from(), { businessId: BAKERY }),
      insights: () => analytics.insights(token, from(), { businessId: BAKERY }),
      export: () => analytics.export(token, from(), { format: "csv", businessId: BAKERY }),
      "agent job": () => analytics.act(token, from(), { insightId: "x", businessId: BAKERY }),
      "agent undo": () => analytics.undo(token, from(), { insightId: "x", businessId: BAKERY }),
      import: () => analytics.importData(token, from(), { source: "foot_traffic", csv: "date\n2026-12-01", businessId: BAKERY }),
      "remove import": () => analytics.removeImport(token, from(), { source: "foot_traffic", businessId: BAKERY }),
      redemption: () => analytics.logRedemption(token, from(), { promotionId: "x", count: 1, businessId: BAKERY }),
      switch: () => analytics.switchBusiness(token, from(), { position: 0, businessId: BAKERY }),
      "site read": () => sites.getState(caller, BAKERY),
      "agent generate": () => sites.generate(caller, { businessId: BAKERY, facts: facts({ photos: [] }) }),
      "agent regenerate": () => sites.regenerate(caller, { businessId: BAKERY, section: "hero" }),
      "site save": () => sites.save(caller, { businessId: BAKERY }),
      "site publish": () => sites.publish(caller, { businessId: BAKERY }),
      "site takedown": () => sites.takedown(caller, { businessId: BAKERY }),
      "site upload": () => sites.upload(caller, { businessId: BAKERY, bytes: png, claimedType: "image/png" }),
    };
    for (const [door, attempt] of Object.entries(doors)) {
      expect(await rejects(attempt()), door).toMatchObject({ status: 404 });
    }
    expect(JSON.stringify([await store.get(BAKERY), await store.getDraft(BAKERY)])).toBe(before);
    expect(logs.filter((l) => l.includes("other_business") && l.includes(BAKERY))).toHaveLength(Object.keys(doors).length);
  });

  it("switching businesses is rate limited, so ids can't be tried over and over", async () => {
    const { token } = await withGoogle(MARIA.email);
    let last: HttpError | null = null;
    for (let i = 0; i <= POLICIES.accountEdit.max && last?.status !== 429; i++) last = await rejects(account.chooseBusiness(from(), token, { businessId: SALON }));
    expect(last).toMatchObject({ status: 429 });
  });

  it("an id in a request never picks the business, even among one's own", async () => {
    const { token } = await withGoogle(MARIA.email);
    await account.chooseBusiness(from(), token, { businessId: BAKERY });
    expect(await rejects(account.savePromotion(from(), token, promo(CAFE)))).toMatchObject({ status: 404 });
    expect(await rejects(analytics.dashboard(token, from(), { businessId: CAFE }))).toMatchObject({ status: 404 });
    await expect(analytics.dashboard(token, from(), { businessId: BAKERY })).resolves.toBeTruthy();
  });
});

describe("when a business's email changes", () => {
  it("the old owner loses it at once, in every session, by every way of signing in", async () => {
    const old = await withGoogle(SAM.email);
    const elsewhere = await withGoogle(SAM.email);
    const next = "sam.new@example.com";
    later();
    await account.requestEmailChange(from(), old.token, { email: next });
    const code = mail.at(-1)!.text.match(/\d{6}/)![0];
    const moved = await account.confirmEmailChange(from(), old.token, { email: next, code });
    expect(moved.account.role).toBe("owner");
    for (const token of [old.token, elsewhere.token]) {
      expect(await sessions.get(token)).toBeNull();
      expect(await rejects(analytics.dashboard(token, from(), {}))).toMatchObject({ status: 401 });
    }
    const again = await withGoogle(SAM.email);
    expect(again.account).toMatchObject({ role: "user", choices: [] });
    expect(await rejects(sites.getState(await builder(again.token), SALON))).toMatchObject({ status: 404 });
    expect((await withGoogle(next)).account.choices).toEqual([expect.objectContaining({ businessId: SALON })]);
  });

  it("an operator releasing a claim signs the claimant out", async () => {
    const { token } = await withGoogle(SAM.email);
    await releaseClaim(store, SALON, undefined, new Date(clock), undefined, sessions);
    expect(await sessions.get(token)).toBeNull();
  });

  it("even a session that survived finds nothing, and is ended", async () => {
    const { token } = await withGoogle(SAM.email);
    const other = createOtpService({ secret: SECRET, sender: null }).contactHash(normalizeContact("someone@else.example"));
    await store.update(SALON, (r) => ({ ...r, claimedBy: { ...r.claimedBy!, contactHash: other } }));
    expect(await rejects(analytics.dashboard(token, from(), {}))).toMatchObject({ status: 401 });
    expect(await sessions.get(token)).toBeNull();
  });
});

describe("when Google is briefly unreachable", () => {
  const good = (flow: { nonce: string }) => Response.json({ id_token: idToken({ nonce: flow.nonce }) });
  const clientAnswering = (flow: { nonce: string }, tokens: (() => Promise<Response>)[]) => {
    let asked = 0;
    const client = createGoogleClient(CLIENT, {
      now: () => NOW,
      fetchImpl: (async (to: string) => (String(to).includes("/token") ? tokens[Math.min(asked++, tokens.length - 1)]() : fetchKeys(to))) as unknown as typeof fetch,
    });
    return { client, flow, asked: () => asked, ok: () => good(flow) };
  };

  it("tries the exchange once more after a dropped connection or a fault at Google", async () => {
    for (const first of [() => Promise.reject(new Error("socket closed")), async () => new Response("oops", { status: 503 })]) {
      const flow = newFlow();
      const run = clientAnswering(flow, [first, async () => good(flow)]);
      await expect(run.client.signIn("code", flow, "http://x/cb")).resolves.toMatchObject({ sub: "google-sub-1" });
      expect(run.asked()).toBe(2);
    }
  });

  it("doesn't ask again after Google has said no, and logs only Google's short reason", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const flow = newFlow();
    const run = clientAnswering(flow, [async () => Response.json({ error: "invalid_grant", error_description: "code secret-ish" }, { status: 400 })]);
    expect(await reason(run.client.signIn("code", flow, "http://x/cb"))).toBe("exchange_failed");
    expect(run.asked()).toBe(1);
    expect(warn.mock.calls.flat().join(" ")).toBe("[auth] event=google_exchange status=400 error=invalid_grant");
    warn.mockRestore();
  });
});
