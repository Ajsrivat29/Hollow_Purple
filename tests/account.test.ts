import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { CODE_SENT_MESSAGE, RESEND_COOLDOWN_SECONDS, requestCodeSchema, verifyCodeSchema } from "@/lib/account/api";
import { createUsers } from "@/lib/server/account/users";
import { releaseClaim } from "@/lib/server/account/claims";
import { createAccountService, type AccountService } from "@/lib/server/account/service";
import {
  ACCOUNT_SESSION_TTL_SECONDS,
  accountCookie,
  createAccountSessions,
  expiredCookie,
  type AccountSessions,
} from "@/lib/server/account/session";
import { MailError, type Mailer, type MailMessage } from "@/lib/server/mail/mailer";
import { assertBrowserOrigin, HttpError } from "@/lib/server/sites/http";
import { createLimiter, POLICIES, type Limiter } from "@/lib/server/sites/limits";
import { createOtpService, MAX_ATTEMPTS, OTP_TTL_SECONDS, type OtpSender } from "@/lib/server/sites/otp";
import { createSitesService, type Caller, type SitesService } from "@/lib/server/sites/service";
import { emptySession, resolveSecret } from "@/lib/server/sites/session";
import { createSiteStore, type SiteStore } from "@/lib/server/sites/store";
import { facts, goodCopy } from "./helpers/site-fixtures";

const SECRET = "account-test-secret-".repeat(3);
const CLAIM_CODE = "111111";

const ALICE = "alice@alpha.example";
const BOB = "bob@bravo.example";
const STRANGER = "nobody@nowhere.example";
const ALPHA = "demo-alpha-bakery";
const ALPHA_TWO = "demo-alpha-annex";
const BRAVO = "demo-bravo-barbers";

const LISTINGS: Record<string, string> = { [ALPHA]: "Alpha Bakery", [ALPHA_TWO]: "Alpha Annex", [BRAVO]: "Bravo Barbers" };

let dir: string;
let clock: number;
let store: SiteStore;
let limiter: Limiter;
let sites: SitesService;
let sessions: AccountSessions;
let account: AccountService;
let mail: MailMessage[];
let logs: string[];
let issued: string[];
let mailFails: boolean;

function build(options: { mailer?: Mailer | null; devEcho?: boolean } = {}) {
  const now = () => clock;
  const claimSender: OtpSender = { async send() {} };
  limiter = createLimiter(now);
  sites = createSitesService({
    store,
    limiter,
    otp: createOtpService({ secret: SECRET, sender: claimSender, now, generate: () => CLAIM_CODE }),
    ai: () => {
      throw new Error("no AI in these tests");
    },
    now: () => new Date(clock),
  });
  sessions = createAccountSessions({ dir: path.join(dir, "account-sessions"), secret: SECRET, now });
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
      // Predictable and never repeating, so tests can tell codes apart.
      generate: () => {
        const code = String(500_000 + issued.length * 7);
        issued.push(code);
        return code;
      },
    }),
    sessions,
    users: createUsers({ dir: path.join(dir, "users"), secret: SECRET, now }),
    mailer: options.mailer === undefined ? mailer : options.mailer,
    listing: async (id) => {
      const name = LISTINGS[id];
      if (!name) throw new Error("not found");
      return { name, offers: id === ALPHA ? [{ title: "10% off bread", description: "Weekdays.", expiresAt: null }] : [] };
    },
    otpDevEcho: options.devEcho ?? false,
    log: (line) => logs.push(line),
  });
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "essex-account-"));
  store = createSiteStore(dir);
  clock = Date.parse("2026-12-03T12:00:00Z");
  mail = [];
  logs = [];
  issued = [];
  mailFails = false;
  build();
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const from = (ip = "2.2.2.2") => ({ ip });
const rejects = async (p: Promise<unknown>) => (await p.then(() => null, (e) => e)) as HttpError;
const seconds = (n: number) => {
  clock += n * 1000;
};
const pastCooldown = () => seconds(RESEND_COOLDOWN_SECONDS + 1);
const notThe = (code: string) => (code === "000000" ? "000001" : "000000");

/** Registers a business to an email the real way: the listing claim with a one-time code. */
async function register(businessId: string, email: string) {
  const anon: Caller = { ip: `10.0.0.${Object.keys(LISTINGS).indexOf(businessId) + 1}`, session: emptySession() };
  await sites.requestCode(anon, { businessId, contact: email });
  await sites.confirmCode(anon, { businessId, contact: email, code: CLAIM_CODE });
  pastCooldown();
}

/** Asks for a sign-in code and lets the mail go out. Returns the code in the email. */
async function mailedCode(email: string, ip = "2.2.2.2"): Promise<string> {
  const before = mail.length;
  const { deliver } = await account.requestCode(from(ip), { email });
  await deliver();
  expect(mail.length).toBe(before + 1);
  return mail.at(-1)!.text.match(/\d{6}/)![0];
}

async function signIn(email: string, ip = "2.2.2.2") {
  const code = await mailedCode(email, ip);
  return account.verifyCode(from(ip), { email, code });
}

/** The builder's view of a browser that holds only an account session. */
async function builderCaller(token: string): Promise<Caller> {
  const session = await sessions.get(token);
  return { ip: "2.2.2.2", session: emptySession(), accountHash: session?.contactHash ?? null, accountActive: session?.active ?? null };
}

const choose = (token: string, businessId: string) => account.chooseBusiness(from(), token, { businessId });

/* ─────────────────────────────── valid flow ──────────────────────────── */

describe("signing in with a registered business email", () => {
  it("mails a code, then opens that owner's account until they sign out", async () => {
    await register(ALPHA, ALICE);

    const { body, deliver } = await account.requestCode(from(), { email: ALICE });
    expect(body).toEqual({ message: CODE_SENT_MESSAGE, expiresInSeconds: OTP_TTL_SECONDS, resendInSeconds: 60 });
    expect(mail).toHaveLength(0); // mailing happens after the response
    await deliver();
    expect(mail).toHaveLength(1);
    const code = issued.at(-1)!;
    expect(mail[0].to).toBe(ALICE);
    expect(mail[0].text).toBe(`Your code is ${code}. It expires in 10 minutes. If you didn't request this, ignore it.`);
    expect(mail[0].html).toContain(code);

    const signedIn = await account.verifyCode(from(), { email: ALICE, code });
    expect(signedIn.account).toMatchObject({ email: ALICE, plan: "free" });
    expect(signedIn.account.businesses).toEqual([
      expect.objectContaining({
        businessId: ALPHA,
        name: "Alpha Bakery",
        status: "claimed",
        siteUrl: null,
        listed: true,
        offers: [{ title: "10% off bread", description: "Weekdays.", expiresAt: null }],
      }),
    ]);
    expect((await account.current(from(), signedIn.token))?.email).toBe(ALICE);

    await account.logout(from(), signedIn.token);
    expect(await account.current(from(), signedIn.token)).toBeNull();
    expect(await sessions.get(signedIn.token)).toBeNull();
  });

  it("prefers the name the owner gave in their website draft, and shows the published link", async () => {
    await register(ALPHA, ALICE);
    const f = facts({ businessName: "Alpha Bakery & Sons", photos: [] });
    const stamp = new Date(clock).toISOString();
    await store.putDraft(ALPHA, { version: 1, facts: f, copy: goodCopy(f), generatedAt: stamp, updatedAt: stamp, issues: [], needsOwnerAttention: false });
    await store.update(ALPHA, (r) => ({ ...r, siteStatus: "published", siteSlug: "alpha-bakery-ab12", publishedAt: stamp }));
    const { account: view } = await signIn(ALICE);
    expect(view.businesses[0]).toMatchObject({ name: "Alpha Bakery & Sons", status: "published", siteUrl: "/b/alpha-bakery-ab12" });
  });

  it("still opens the account when the listing has left the directory", async () => {
    await register("demo-gone", ALICE);
    const { account: view } = await signIn(ALICE);
    expect(view.businesses[0]).toMatchObject({ name: "Your business", listed: false, offers: [] });
  });

  it("replaces the browser's previous session on a new sign-in", async () => {
    await register(ALPHA, ALICE);
    const first = await signIn(ALICE);
    pastCooldown();
    const code = await mailedCode(ALICE);
    const second = await account.verifyCode(from(), { email: ALICE, code }, first.token);
    expect(second.token).not.toBe(first.token);
    expect(await sessions.get(first.token)).toBeNull();
    expect(await sessions.get(second.token)).not.toBeNull();
  });

  it("normalises and validates the email the same way for the browser and the server", () => {
    expect(requestCodeSchema.parse({ email: "  Alice@Alpha.Example " })).toEqual({ email: ALICE });
    for (const bad of ["", "alice", "alice@", "a@b", "a b@c.example", "alice@alpha.example\r\nBcc: x@y.example", "<a@b.example>", `${"a".repeat(130)}@b.example`]) {
      expect(requestCodeSchema.safeParse({ email: bad }).success, bad).toBe(false);
    }
    for (const bad of ["12345", "1234567", "12345a", ""]) expect(verifyCodeSchema.safeParse({ email: ALICE, code: bad }).success).toBe(false);
  });
});

/* ───────────────────────── no account enumeration ────────────────────── */

describe("signing up with a new email", () => {
  it("gets the same answer as a registered one, and is mailed its code", async () => {
    await register(ALPHA, ALICE);
    const known = await account.requestCode(from(), { email: ALICE });
    const unknown = await account.requestCode(from(), { email: STRANGER });
    expect(unknown.body).toEqual(known.body);
    await unknown.deliver();
    expect(mail.map((m) => m.to)).toEqual([STRANGER]);
  });

  it("makes a user account that reaches no business, and finds it again next time", async () => {
    await register(ALPHA, ALICE);
    const first = await signIn(STRANGER);
    expect(first.account).toMatchObject({ email: STRANGER, role: "user", choices: [], businesses: [] });
    expect((await rejects(choose(first.token, ALPHA))).status).toBe(404);
    await account.logout(from(), first.token);
    pastCooldown();
    expect((await signIn(STRANGER)).account.role).toBe("user");
  });

  it("makes no account until the right code is entered", async () => {
    const code = await mailedCode(STRANGER);
    await rejects(account.verifyCode(from(), { email: STRANGER, code: notThe(code) }));
    expect(await readdir(path.join(dir, "users")).catch(() => [])).toEqual([]);
    await account.verifyCode(from(), { email: STRANGER, code });
    expect(await readdir(path.join(dir, "users"))).toHaveLength(1);
  });

  it("stops mailing new addresses at the daily ceiling, but never people it knows", async () => {
    await register(ALPHA, ALICE);
    for (let i = 0; i < POLICIES.accountSignupGlobal.max; i++) {
      await (await account.requestCode(from(`12.0.${i}.1`), { email: `n${i}@many.example` })).deliver();
    }
    expect(mail).toHaveLength(POLICIES.accountSignupGlobal.max);
    const over = await account.requestCode(from("13.0.0.1"), { email: STRANGER });
    expect(over.body.message).toBe(CODE_SENT_MESSAGE);
    await over.deliver();
    expect(mail).toHaveLength(POLICIES.accountSignupGlobal.max);
    expect(logs.some((l) => l.includes("event=signup_capped"))).toBe(true);
    await mailedCode(ALICE, "14.0.0.1");
  });

  it("fails verification with the same errors, including lockout and expiry", async () => {
    await register(ALPHA, ALICE);
    const transcript = async (email: string, ip: string) => {
      const seen: [number, string, string][] = [];
      const guess = async () => {
        const e = await rejects(account.verifyCode(from(ip), { email, code: "000000" }));
        seen.push([e.status, e.code, e.message]);
      };
      await guess(); // before any code was asked for
      await account.requestCode(from(ip), { email });
      for (let i = 0; i <= MAX_ATTEMPTS; i++) await guess();
      pastCooldown();
      await account.requestCode(from(ip), { email });
      seconds(OTP_TTL_SECONDS + 1);
      await guess();
      return seen;
    };
    expect(await transcript(STRANGER, "3.3.3.3")).toEqual(await transcript(ALICE, "4.4.4.4"));
  });

  it("answers the same when the mail provider fails, and logs it", async () => {
    await register(ALPHA, ALICE);
    mailFails = true;
    const { body, deliver } = await account.requestCode(from(), { email: ALICE });
    expect(body.message).toBe(CODE_SENT_MESSAGE);
    await expect(deliver()).resolves.toBeUndefined();
    expect(logs.some((l) => l.includes("event=code_send_failed") && l.includes("reason=EAUTH"))).toBe(true);
  });

  it("refuses every email alike when no mailer is set up", async () => {
    await register(ALPHA, ALICE);
    build({ mailer: null });
    for (const email of [ALICE, STRANGER]) expect((await rejects(account.requestCode(from(), { email }))).status).toBe(503);
  });
});

/* ─────────────────────────────── bad codes ───────────────────────────── */

describe("codes", () => {
  beforeEach(async () => {
    await register(ALPHA, ALICE);
  });

  it("a wrong code is refused and says how many tries are left", async () => {
    const code = await mailedCode(ALICE);
    const err = await rejects(account.verifyCode(from(), { email: ALICE, code: notThe(code) }));
    expect(err).toMatchObject({ status: 400, code: "CODE_INCORRECT" });
    expect(err.message).toContain(`${MAX_ATTEMPTS - 1} tries left`);
    await expect(account.verifyCode(from(), { email: ALICE, code })).resolves.toBeTruthy(); // still usable
  });

  it("an expired code is refused", async () => {
    const code = await mailedCode(ALICE);
    seconds(OTP_TTL_SECONDS + 1);
    expect(await rejects(account.verifyCode(from(), { email: ALICE, code }))).toMatchObject({ status: 400, code: "CODE_EXPIRED" });
  });

  it("a code is good right up to ten minutes", async () => {
    const code = await mailedCode(ALICE);
    seconds(OTP_TTL_SECONDS - 1);
    await expect(account.verifyCode(from(), { email: ALICE, code })).resolves.toBeTruthy();
  });

  it("a code works once only", async () => {
    const code = await mailedCode(ALICE);
    await account.verifyCode(from(), { email: ALICE, code });
    expect(await rejects(account.verifyCode(from(), { email: ALICE, code }))).toMatchObject({ code: "CODE_EXPIRED" });
  });

  it("asking for a new code kills the old one", async () => {
    const first = await mailedCode(ALICE);
    pastCooldown();
    const second = await mailedCode(ALICE);
    expect(second).not.toBe(first);
    expect(await rejects(account.verifyCode(from(), { email: ALICE, code: first }))).toMatchObject({ code: "CODE_INCORRECT" });
    await expect(account.verifyCode(from(), { email: ALICE, code: second })).resolves.toBeTruthy();
  });

  it(`locks after ${MAX_ATTEMPTS} wrong guesses, even against the right code, until a new one is sent`, async () => {
    const code = await mailedCode(ALICE);
    for (let i = 1; i < MAX_ATTEMPTS; i++) {
      expect(await rejects(account.verifyCode(from(), { email: ALICE, code: notThe(code) }))).toMatchObject({ code: "CODE_INCORRECT" });
    }
    expect(await rejects(account.verifyCode(from(), { email: ALICE, code: notThe(code) }))).toMatchObject({ code: "CODE_LOCKED" });
    expect(await rejects(account.verifyCode(from(), { email: ALICE, code }))).toMatchObject({ code: "CODE_LOCKED" });
    expect(logs.filter((l) => l.includes("event=lockout"))).toHaveLength(1);
    pastCooldown();
    await expect(signIn(ALICE)).resolves.toBeTruthy();
  });

  it("a code sent to one owner does nothing for another", async () => {
    await register(BRAVO, BOB);
    const aliceCode = await mailedCode(ALICE);
    await mailedCode(BOB, "5.5.5.5");
    expect(await rejects(account.verifyCode(from(), { email: BOB, code: aliceCode }))).toMatchObject({ code: "CODE_INCORRECT" });
  });

  it("a listing-claim code is not a sign-in code", async () => {
    await sites.requestCode({ ip: "6.6.6.6", session: emptySession() }, { businessId: ALPHA_TWO, contact: ALICE });
    expect(await rejects(account.verifyCode(from(), { email: ALICE, code: CLAIM_CODE }))).toMatchObject({ code: "CODE_EXPIRED" });
  });
});

/* ────────────────────────────── rate limits ──────────────────────────── */

describe("rate limits", () => {
  beforeEach(async () => {
    await register(ALPHA, ALICE);
  });

  const expect429 = async (p: Promise<unknown>) => {
    const err = await rejects(p);
    expect(err).toMatchObject({ status: 429, code: "RATE_LIMITED" });
    expect(Number(err.headers["Retry-After"])).toBeGreaterThan(0);
    return err;
  };

  it("makes you wait a minute before resending", async () => {
    await account.requestCode(from(), { email: ALICE });
    seconds(30);
    const err = await expect429(account.requestCode(from(), { email: ALICE }));
    expect(Number(err.headers["Retry-After"])).toBeLessThanOrEqual(30);
    seconds(31);
    await expect(account.requestCode(from(), { email: ALICE })).resolves.toBeTruthy();
  });

  it.each([
    ["a registered email", ALICE],
    ["a new email", STRANGER],
  ])("caps codes per hour for %s, whichever address asks", async (_label, email) => {
    for (let i = 0; i < POLICIES.accountSendEmail.max; i++) {
      await account.requestCode(from(`7.7.7.${i}`), { email });
      pastCooldown();
    }
    await expect429(account.requestCode(from("7.7.8.1"), { email }));
    seconds(60 * 60);
    await expect(account.requestCode(from("7.7.8.1"), { email })).resolves.toBeTruthy();
  });

  it("caps sends from one IP across many emails", async () => {
    for (let i = 0; i < POLICIES.accountSendIp.max; i++) await account.requestCode(from("8.8.8.8"), { email: `p${i}@many.example` });
    await expect429(account.requestCode(from("8.8.8.8"), { email: ALICE }));
    await expect(account.requestCode(from("8.8.4.4"), { email: ALICE })).resolves.toBeTruthy();
  });

  it("caps guesses per email, across codes and IPs", async () => {
    let guesses = 0;
    let code = "";
    while (guesses < POLICIES.accountVerifyEmail.max) {
      pastCooldown();
      code = await mailedCode(ALICE);
      for (let i = 0; i < MAX_ATTEMPTS && guesses < POLICIES.accountVerifyEmail.max; i++, guesses++) {
        await rejects(account.verifyCode(from(`9.9.${guesses}.1`), { email: ALICE, code: notThe(code) }));
      }
    }
    pastCooldown();
    code = await mailedCode(ALICE);
    await expect429(account.verifyCode(from("9.9.200.1"), { email: ALICE, code }));
  });

  it("caps guesses from one IP across many emails", async () => {
    for (let i = 0; i < POLICIES.accountVerifyIp.max; i++) {
      await rejects(account.verifyCode(from("11.0.0.1"), { email: `q${i}@many.example`, code: "000000" }));
    }
    const code = await mailedCode(ALICE);
    await expect429(account.verifyCode(from("11.0.0.1"), { email: ALICE, code }));
    expect(logs.some((l) => l.includes("event=rate_limited") && l.includes("action=verify"))).toBe(true);
  });
});

/* ──────────────────────────── tenant isolation ───────────────────────── */

describe("one owner can never reach another's business", () => {
  beforeEach(async () => {
    await register(ALPHA, ALICE);
    await register(ALPHA_TWO, ALICE);
    await register(BRAVO, BOB);
    const stamp = new Date(clock).toISOString();
    const f = facts({ businessName: "Bravo Secret Draft", photos: [] });
    await store.putDraft(BRAVO, { version: 1, facts: f, copy: goodCopy(f), generatedAt: stamp, updatedAt: stamp, issues: [], needsOwnerAttention: false });
  });

  it("an account lists its own businesses and nothing of anyone else's", async () => {
    const alice = await signIn(ALICE);
    const bob = await signIn(BOB, "5.5.5.5");
    // Two businesses: a chooser of her own two, and no dashboard until she picks.
    expect(alice.account.choices.map((b) => b.businessId)).toEqual([ALPHA_TWO, ALPHA]);
    expect(alice.account.businesses).toEqual([]);
    expect(bob.account.businesses.map((b) => b.businessId)).toEqual([BRAVO]);
    expect((await choose(alice.token, ALPHA)).businesses.map((b) => b.businessId)).toEqual([ALPHA]);
    const seenByAlice = JSON.stringify(await account.current(from(), alice.token));
    for (const secret of [BRAVO, BOB, "Bravo"]) expect(seenByAlice).not.toContain(secret);
    expect(await rejects(choose(alice.token, BRAVO))).toMatchObject({ status: 404, code: "NOT_FOUND" });
  });

  it("an account session opens the website builder for its chosen business only", async () => {
    const { token } = await signIn(ALICE);
    await choose(token, ALPHA);
    const alice = await builderCaller(token);
    await expect(sites.getState(alice, ALPHA)).resolves.toBeTruthy();

    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
    for (const attempt of [
      () => sites.getState(alice, ALPHA_TWO),
      () => sites.getState(alice, BRAVO),
      () => sites.generate(alice, { businessId: BRAVO, facts: facts({ photos: [] }) }),
      () => sites.regenerate(alice, { businessId: BRAVO, section: "hero" }),
      () => sites.save(alice, { businessId: BRAVO }),
      () => sites.publish(alice, { businessId: BRAVO }),
      () => sites.takedown(alice, { businessId: BRAVO }),
      () => sites.upload(alice, { businessId: BRAVO, bytes: png, claimedType: "image/png" }),
    ]) {
      expect(await rejects(attempt())).toMatchObject({ status: 404 });
    }
    // Nobody holds this one, so there is nothing to reach: it still has to be claimed.
    expect(await rejects(sites.getState(alice, "demo-never-claimed"))).toMatchObject({ status: 401 });
    expect((await store.get(BRAVO))?.siteStatus).toBe("claimed");
  });

  it("nobody can take over a registered business with their own email", async () => {
    const mallory: Caller = { ip: "12.0.0.1", session: emptySession() };
    expect(await rejects(sites.requestCode(mallory, { businessId: ALPHA, contact: BOB }))).toMatchObject({ status: 409, code: "OWNER_SIGN_IN" });
    expect(await rejects(sites.confirmCode(mallory, { businessId: ALPHA, contact: BOB, code: CLAIM_CODE }))).toMatchObject({ status: 400 });
    expect((await signIn(BOB, "5.5.5.5")).account.choices.map((b) => b.businessId)).toEqual([BRAVO]);
    expect((await signIn(ALICE)).account.choices.map((b) => b.businessId)).toContain(ALPHA);
  });

  it("access is checked against the record on every request, not remembered from sign-in", async () => {
    const bob = await signIn(BOB, "5.5.5.5");
    const caller = await builderCaller(bob.token);
    await expect(sites.getState(caller, BRAVO)).resolves.toBeTruthy();

    await store.update(BRAVO, (r) => ({ ...r, siteStatus: "taken_down", takenDownReason: "moderation" }));
    expect(await rejects(sites.getState(caller, BRAVO))).toMatchObject({ status: 404 });
    expect(await account.current(from(), bob.token)).toBeNull();
    expect(await sessions.get(bob.token)).toBeNull(); // ended, not just hidden
    expect(logs.some((l) => l.includes("event=session_revoked"))).toBe(true);
  });

  it("after an operator releases a claim, the previous claimant is signed out and shut out at once", async () => {
    const bob = await signIn(BOB, "5.5.5.5");
    const stale = await builderCaller(bob.token);
    await expect(sites.getState(stale, BRAVO)).resolves.toBeTruthy();

    await releaseClaim(store, BRAVO, undefined, new Date(clock), undefined, sessions);
    expect(await sessions.get(bob.token)).toBeNull();
    expect(await rejects(sites.getState(stale, BRAVO))).toMatchObject({ status: 401 });
    pastCooldown();
    await register(BRAVO, "newowner@bravo.example");
    expect(await rejects(sites.getState(stale, BRAVO))).toMatchObject({ status: 404 });
  });

  it("an owner who took their website down still sees the business, and edits it from the account", async () => {
    const alice = await signIn(ALICE);
    await store.update(ALPHA, (r) => ({ ...r, siteStatus: "taken_down", takenDownReason: "owner" }));
    expect((await choose(alice.token, ALPHA)).businesses[0].status).toBe("taken_down");
    await expect(sites.getState(await builderCaller(alice.token), ALPHA)).resolves.toBeTruthy();
    const bob = await signIn(BOB, "5.5.5.5");
    expect(await rejects(sites.getState(await builderCaller(bob.token), ALPHA))).toMatchObject({ status: 404 });
  });

  it("made-up, altered, expired and foreign tokens open nothing", async () => {
    const { token } = await signIn(ALICE);
    const altered = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;
    for (const bad of [undefined, null, "", "x", altered, "A".repeat(43), "../../records/demo-bravo-barbers"]) {
      expect(await account.current(from(), bad)).toBeNull();
    }
    const otherServer = createAccountSessions({ dir: path.join(dir, "account-sessions"), secret: "x".repeat(40), now: () => clock });
    expect(await otherServer.get(token)).toBeNull();
    seconds(ACCOUNT_SESSION_TTL_SECONDS + 1);
    expect(await account.current(from(), token)).toBeNull();
  });
});

/* ─────────────────────────── nothing leaks ───────────────────────────── */

describe("secrets stay secret", () => {
  async function everyFile(root: string): Promise<string> {
    let out = "";
    for (const entry of await readdir(root, { withFileTypes: true, recursive: true })) {
      if (entry.isFile()) out += `${entry.name}\n${await readFile(path.join(entry.parentPath, entry.name), "utf8")}\n`;
    }
    return out;
  }

  it("keeps no code, token or raw email on disk, and logs events without codes or addresses", async () => {
    await register(ALPHA, ALICE);
    const code = await mailedCode(ALICE);
    await rejects(account.verifyCode(from("bad\nip event=forged"), { email: ALICE, code: notThe(code) }));
    const { token } = await account.verifyCode(from(), { email: ALICE, code });

    const disk = await everyFile(dir);
    for (const secret of [code, token, ALICE]) expect(disk).not.toContain(secret);

    await account.logout(from(), token);
    const log = logs.join("\n");
    for (const event of ["code_requested", "code_sent", "verify_failed", "verify_ok", "logout"]) expect(log).toContain(`event=${event}`);
    for (const secret of [...issued, token, ALICE, "event=forged"]) expect(log).not.toContain(secret);
  });

  it("uses an httpOnly, same-site cookie that is Secure in production", () => {
    const live = accountCookie("t".repeat(43), true);
    for (const attr of ["el_account=", "HttpOnly", "SameSite=Lax", "Path=/", "Secure", `Max-Age=${ACCOUNT_SESSION_TTL_SECONDS}`]) expect(live).toContain(attr);
    expect(accountCookie("t", false)).not.toContain("Secure");
    expect(expiredCookie("el_account", true)).toContain("Max-Age=0");
  });

  it("only accepts sign-in requests from this site's own pages", () => {
    const req = (headers: Record<string, string>) => new Request("http://localhost:3000/api/account/logout", { method: "POST", headers: { host: "localhost:3000", ...headers } });
    expect(() => assertBrowserOrigin(req({ origin: "http://localhost:3000" }))).not.toThrow();
    expect(() => assertBrowserOrigin(req({ origin: "http://localhost:3000", "sec-fetch-site": "same-origin" }))).not.toThrow();
    for (const headers of [{}, { origin: "https://evil.example" }, { origin: "null" }, { origin: "http://localhost:3000", "sec-fetch-site": "cross-site" }]) {
      expect(() => assertBrowserOrigin(req(headers as Record<string, string>))).toThrow(HttpError);
    }
  });

  it("keeps the development secret across restarts, and never invents one in production", () => {
    const first = resolveSecret(undefined, false, dir);
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(resolveSecret(undefined, false, dir)).toBe(first);
    expect(resolveSecret("configured".repeat(4), false, dir)).toBe("configured".repeat(4));
    expect(() => resolveSecret(undefined, true, dir)).toThrow(/SESSION_SECRET/);
  });

  it("makes six-digit codes from the system's secure random source by default", () => {
    const otp = createOtpService({ secret: SECRET, sender: null });
    const contact = { channel: "email" as const, value: ALICE, masked: "a***@alpha.example" };
    const codes = Array.from({ length: 50 }, () => otp.issue("account", contact).code);
    for (const code of codes) expect(code).toMatch(/^\d{6}$/);
    expect(new Set(codes).size).toBeGreaterThan(45);
  });
});
