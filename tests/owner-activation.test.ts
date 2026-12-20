/**
 * "Owner activated": set by the first successful emailed code, permanent, and
 * all the public ever learns of it is one yes/no flag.
 */
import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createUsers } from "@/lib/server/account/users";
import { releaseClaim } from "@/lib/server/account/claims";
import { createAccountService, type AccountService } from "@/lib/server/account/service";
import { createAccountSessions, type AccountSessions } from "@/lib/server/account/session";
import { DEMO_OWNERS, seedDemo } from "@/lib/server/analytics/seed";
import { createAnalyticsStore } from "@/lib/server/analytics/store";
import type { MailMessage } from "@/lib/server/mail/mailer";
import { activateOwner } from "@/lib/server/sites/activation";
import type { HttpError } from "@/lib/server/sites/http";
import { createLimiter } from "@/lib/server/sites/limits";
import { createOtpService, normalizeContact } from "@/lib/server/sites/otp";
import { createSitesService, type Caller, type SitesService } from "@/lib/server/sites/service";
import { emptySession } from "@/lib/server/sites/session";
import { createSiteStore, type SiteStore } from "@/lib/server/sites/store";
import { RESEND_COOLDOWN_SECONDS } from "@/lib/account/api";
import { verifyConfirmSchema } from "@/lib/sites/api";
import { withSite } from "@/lib/sites/overlay";
import { emptySiteRecord, siteCopySchema, siteDraftSchema } from "@/lib/sites/schemas";
import { facts, goodCopy } from "./helpers/site-fixtures";

const SECRET = "activation-test-secret-".repeat(3);
const CLAIM_CODE = "111111";
const ALICE = "alice@alpha.example";
const BOB = "bob@bravo.example";
const ALPHA = "demo-alpha-bakery";
const ALPHA_TWO = "demo-alpha-annex";
const BRAVO = "demo-bravo-barbers";
const UNTOUCHED = "demo-corner-shop";

let dir: string;
let clock: number;
let store: SiteStore;
let sessions: AccountSessions;
let sites: SitesService;
let account: AccountService;
let mail: MailMessage[];

const hashOf = (email: string) => createOtpService({ secret: SECRET, sender: null }).contactHash(normalizeContact(email));

function build(useStore: SiteStore = store) {
  const now = () => clock;
  const limiter = createLimiter(now);
  sites = createSitesService({
    store: useStore,
    limiter,
    otp: createOtpService({ secret: SECRET, sender: { async send() {} }, now, generate: () => CLAIM_CODE }),
    ai: () => {
      throw new Error("no AI in these tests");
    },
    now: () => new Date(clock),
  });
  sessions = createAccountSessions({ dir: path.join(dir, "account-sessions"), secret: SECRET, now });
  account = createAccountService({
    store: useStore,
    limiter,
    otp: createOtpService({ secret: SECRET, sender: null, now }),
    sessions,
    users: createUsers({ dir: path.join(dir, "users"), secret: SECRET, now }),
    mailer: {
      provider: "console",
      async send(message) {
        mail.push(message);
      },
    },
    now,
    log: () => undefined,
  });
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "essex-activation-"));
  store = createSiteStore(dir);
  clock = Date.parse("2026-12-04T12:00:00Z");
  mail = [];
  build();
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const rejects = async (p: Promise<unknown>) => (await p.then(() => null, (e) => e)) as HttpError;
const later = (seconds = RESEND_COOLDOWN_SECONDS + 1) => {
  clock += seconds * 1000;
};
const anon = (ip = "3.3.3.3"): Caller => ({ ip, session: emptySession() });

/** Signs up the real way: the listing claim with a one-time code. */
async function signUp(businessId: string, email: string, ip = "3.3.3.3") {
  await sites.requestCode(anon(ip), { businessId, contact: email });
  const done = await sites.confirmCode(anon(ip), { businessId, contact: email, code: CLAIM_CODE });
  later();
  return done;
}

/** A business set up for an owner who has never signed in, as the demo seed leaves them. */
async function registeredButNeverSignedIn(businessId: string, email: string) {
  await store.update(businessId, (r) => ({
    ...r,
    siteStatus: "claimed",
    claimedBy: { channel: "email", masked: normalizeContact(email).masked, contactHash: hashOf(email), matchesRecord: false },
    claimVerifiedAt: "2026-12-01T00:00:00.000Z",
  }));
}

async function codeFor(email: string, ip = "4.4.4.4") {
  const { deliver } = await account.requestCode({ ip }, { email });
  await deliver();
  later();
  return mail.at(-1)!.text.match(/\d{6}/)![0];
}

const signIn = async (email: string, ip = "4.4.4.4") => account.verifyCode({ ip }, { email, code: await codeFor(email, ip) });

const asAccount = async (token: string): Promise<Caller> => {
  const session = (await sessions.get(token))!;
  return { ...anon(), accountHash: session.contactHash, accountActive: session.active ?? null };
};

const listing = async (businessId: string) => withSite({ id: businessId, name: "A shop", website: null as string | null }, await store.get(businessId));
const offered = async (businessId: string) => (await listing(businessId)).canOfferSiteCreation;
const activatedAt = async (businessId: string) => (await store.get(businessId))?.ownerActivatedAt ?? null;

const draft = () => siteDraftSchema.parse({ version: 1, facts: facts({ photos: [] }), copy: siteCopySchema.parse(goodCopy(facts({ photos: [] }))), generatedAt: "2026-12-04T00:00:00.000Z", updatedAt: "2026-12-04T00:00:00.000Z" });

describe("becoming activated", () => {
  it("signing up activates the business in the same write as the claim", async () => {
    expect(await offered(ALPHA)).toBe(true);
    await signUp(ALPHA, ALICE);
    const record = (await store.get(ALPHA))!;
    expect(record.ownerActivatedAt).toBe(record.claimVerifiedAt);
    expect(record.websiteStatus).toBe("none");
    expect(await offered(ALPHA)).toBe(false);
  });

  it("a failed sign-up leaves nothing behind", async () => {
    await sites.requestCode(anon(), { businessId: ALPHA, contact: ALICE });
    expect((await rejects(sites.confirmCode(anon(), { businessId: ALPHA, contact: ALICE, code: "000000" }))).status).toBe(400);
    expect(await store.get(ALPHA)).toBeNull();
    later(11 * 60);
    expect((await rejects(sites.confirmCode(anon(), { businessId: ALPHA, contact: ALICE, code: CLAIM_CODE }))).status).toBe(400);
    expect(await offered(ALPHA)).toBe(true);
  });

  it("the first sign-in activates every business of that owner, and nobody else's", async () => {
    await registeredButNeverSignedIn(ALPHA, ALICE);
    await registeredButNeverSignedIn(ALPHA_TWO, ALICE);
    await registeredButNeverSignedIn(BRAVO, BOB);
    expect(await activatedAt(ALPHA)).toBeNull();

    await signIn(ALICE);
    const first = await activatedAt(ALPHA);
    expect(first).not.toBeNull();
    expect(await activatedAt(ALPHA_TWO)).toBe(first);
    expect(await activatedAt(BRAVO)).toBeNull();
    expect(await activatedAt(UNTOUCHED)).toBeNull();
    expect(await offered(ALPHA)).toBe(false);
    expect(await offered(BRAVO)).toBe(true);
    expect(await offered(UNTOUCHED)).toBe(true);

    // Idempotent: signing in again changes nothing.
    later(3600);
    await signIn(ALICE);
    expect(await activatedAt(ALPHA)).toBe(first);
  });

  it("a wrong code at sign-in activates nothing", async () => {
    await registeredButNeverSignedIn(ALPHA, ALICE);
    const code = await codeFor(ALICE);
    const wrong = code === "000000" ? "000001" : "000000";
    expect((await rejects(account.verifyCode({ ip: "4.4.4.4" }, { email: ALICE, code: wrong }))).status).toBe(400);
    expect(await activatedAt(ALPHA)).toBeNull();
  });

  it("if marking fails part-way, the sign-in fails, nothing stays marked and no session survives", async () => {
    await registeredButNeverSignedIn(ALPHA, ALICE);
    await registeredButNeverSignedIn(ALPHA_TWO, ALICE);
    let writes = 0;
    build({
      ...store,
      update: (id, change) => {
        // The second business to be marked can't be written.
        if (++writes === 2) return Promise.reject(new Error("disk full"));
        return store.update(id, change);
      },
    });
    await expect(signIn(ALICE)).rejects.toThrow("disk full");
    expect(await activatedAt(ALPHA)).toBeNull();
    expect(await activatedAt(ALPHA_TWO)).toBeNull();
    expect((await readdir(path.join(dir, "account-sessions"))).filter((f) => f.endsWith(".json"))).toEqual([]);

    build();
    later(3600);
    await signIn(ALICE);
    expect(await activatedAt(ALPHA)).not.toBeNull();
    expect(await activatedAt(ALPHA_TWO)).not.toBeNull();
  });

  it("many sign-ins at once agree on one date", async () => {
    await registeredButNeverSignedIn(ALPHA, ALICE);
    await registeredButNeverSignedIn(ALPHA_TWO, ALICE);
    const dates = Array.from({ length: 8 }, (_, i) => `2026-12-04T12:00:0${i}.000Z`);
    await Promise.all(dates.map((at) => activateOwner(store, hashOf(ALICE), [ALPHA, ALPHA_TWO], () => true, at)));
    expect(await activatedAt(ALPHA)).toBe(dates[0]);
    expect(await activatedAt(ALPHA_TWO)).toBe(dates[0]);
  });

  it("two people finishing sign-up at once: one gets the business, whole", async () => {
    await sites.requestCode(anon("5.5.5.1"), { businessId: ALPHA, contact: ALICE });
    await sites.requestCode(anon("5.5.5.2"), { businessId: ALPHA, contact: BOB });
    const results = await Promise.allSettled([
      sites.confirmCode(anon("5.5.5.1"), { businessId: ALPHA, contact: ALICE, code: CLAIM_CODE }),
      sites.confirmCode(anon("5.5.5.2"), { businessId: ALPHA, contact: BOB, code: CLAIM_CODE }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(lost.reason).toMatchObject({ status: 409, code: "OWNER_SIGN_IN" });
    const record = (await store.get(ALPHA))!;
    expect(record.ownerActivatedAt).not.toBeNull();
    expect([hashOf(ALICE), hashOf(BOB)]).toContain(record.claimedBy!.contactHash);
  });

  it("the browser can't set or clear it", () => {
    const parsed = verifyConfirmSchema.parse({ businessId: ALPHA, contact: ALICE, code: CLAIM_CODE, ownerActivatedAt: null, websiteStatus: "none" });
    expect(Object.keys(parsed).sort()).toEqual(["businessId", "code", "contact"]);
  });

  it("seeding demo owners doesn't activate them; signing in does, and seeding again keeps it", async () => {
    const analytics = createAnalyticsStore(path.join(dir, "analytics"));
    await seedDemo({ store, analytics, secret: SECRET, now: clock });
    const maria = DEMO_OWNERS[0];
    const [bakery, cafe] = maria.businesses;
    expect(await activatedAt(bakery)).toBeNull();
    await signIn(maria.email);
    const first = await activatedAt(bakery);
    expect(first).not.toBeNull();
    expect(await activatedAt(cafe)).toBe(first);
    expect(await activatedAt(DEMO_OWNERS[1].businesses[0])).toBeNull();
    await seedDemo({ store, analytics, secret: SECRET, now: clock });
    expect(await activatedAt(bakery)).toBe(first);
  });
});

describe("what the public sees", () => {
  it("gets one yes/no flag and nothing about owners, claims or accounts", async () => {
    await signUp(ALPHA, ALICE);
    const shown = await listing(ALPHA);
    expect(shown).toEqual({ id: ALPHA, name: "A shop", website: null, canOfferSiteCreation: false });
    const text = JSON.stringify(shown);
    const record = (await store.get(ALPHA))!;
    for (const secret of [ALICE, record.claimedBy!.masked, record.claimedBy!.contactHash, "claim", "activated", "websiteStatus", "siteStatus", "approved"]) {
      expect(text).not.toContain(secret);
    }
    // An activated business looks the same as any other that already has a page.
    await store.update(UNTOUCHED, (r) => ({ ...r, siteStatus: "draft", siteSlug: "corner-ab12" }));
    expect(await listing(UNTOUCHED)).toEqual({ ...shown, id: UNTOUCHED });
  });

  it("the claim form is closed the same way to the owner and to a stranger", async () => {
    await signUp(ALPHA, ALICE);
    const owner = await rejects(sites.requestCode(anon("6.0.0.1"), { businessId: ALPHA, contact: ALICE }));
    const stranger = await rejects(sites.requestCode(anon("6.0.0.2"), { businessId: ALPHA, contact: BOB }));
    expect(owner).toMatchObject({ status: 409, code: "OWNER_SIGN_IN" });
    expect([stranger.status, stranger.code, stranger.message]).toEqual([owner.status, owner.code, owner.message]);
    expect(owner.message).not.toMatch(/registered|claimed|someone/i);
    expect(await rejects(sites.getState(anon(), ALPHA))).toMatchObject({ status: 401, code: "OWNER_SIGN_IN" });
    // A business nobody has activated still takes sign-ups.
    later();
    await expect(sites.requestCode(anon("6.0.0.3"), { businessId: BRAVO, contact: BOB })).resolves.toMatchObject({ sent: true });
    expect(await rejects(sites.getState(anon(), BRAVO))).toMatchObject({ status: 401, code: "UNAUTHORIZED" });
  });

  it("a code asked for before someone else signed up is worthless afterwards", async () => {
    await sites.requestCode(anon("7.0.0.1"), { businessId: ALPHA, contact: BOB });
    await signUp(ALPHA, ALICE, "7.0.0.2");
    expect(await rejects(sites.confirmCode(anon("7.0.0.1"), { businessId: ALPHA, contact: BOB, code: CLAIM_CODE }))).toMatchObject({ status: 409 });
    expect((await store.get(ALPHA))!.claimedBy!.contactHash).toBe(hashOf(ALICE));
  });
});

describe("it stays", () => {
  it("through sign-out, a restart, and a deleted website", async () => {
    await signUp(ALPHA, ALICE);
    const first = await activatedAt(ALPHA);
    const { token } = await signIn(ALICE);
    await account.logout({ ip: "4.4.4.4" }, token);
    expect(await offered(ALPHA)).toBe(false);

    const again = await signIn(ALICE);
    const owner = await asAccount(again.token);
    await store.putDraft(ALPHA, draft());
    expect((await store.get(ALPHA))!.websiteStatus).toBe("draft");
    await sites.publish(owner, { businessId: ALPHA });
    expect((await store.get(ALPHA))!.websiteStatus).toBe("published");
    await sites.takedown(owner, { businessId: ALPHA });
    expect((await store.get(ALPHA))!.websiteStatus).toBe("draft");
    expect(await offered(ALPHA)).toBe(false);
    await store.removeDraft(ALPHA);
    expect((await store.get(ALPHA))!.websiteStatus).toBe("none");
    expect(await offered(ALPHA)).toBe(false);

    const restarted = createSiteStore(dir);
    expect((await restarted.get(ALPHA))!.ownerActivatedAt).toBe(first);
  });

  it("a deleted website can be made again from the account only", async () => {
    await signUp(ALPHA, ALICE);
    const owner = await asAccount((await signIn(ALICE)).token);
    await store.putDraft(ALPHA, draft());
    const { url } = await sites.publish(owner, { businessId: ALPHA });
    await sites.takedown(owner, { businessId: ALPHA });
    expect((await rejects(sites.publish(anon(), { businessId: ALPHA }))).status).toBe(401);
    expect((await sites.publish(owner, { businessId: ALPHA })).url).toBe(url);
  });

  it("only an operator releasing a wrong claim undoes it", async () => {
    await signUp(ALPHA, BOB);
    expect(await offered(ALPHA)).toBe(false);
    await releaseClaim(store, ALPHA, undefined, new Date(clock));
    expect(await activatedAt(ALPHA)).toBeNull();
    expect(await offered(ALPHA)).toBe(true);
    await signUp(ALPHA, ALICE, "8.0.0.1");
    expect(await offered(ALPHA)).toBe(false);
  });

  it("claims saved before activation existed count as activated", async () => {
    const old: Record<string, unknown> = {
      ...emptySiteRecord(ALPHA),
      siteStatus: "claimed",
      claimedBy: { channel: "email", masked: "a***@alpha.example", contactHash: hashOf(ALICE), matchesRecord: false },
      claimVerifiedAt: "2026-11-01T00:00:00.000Z",
    };
    delete old.ownerActivatedAt;
    delete old.websiteStatus;
    await mkdir(path.join(dir, "records"), { recursive: true });
    await writeFile(path.join(dir, "records", `${ALPHA}.json`), JSON.stringify(old));
    expect(await activatedAt(ALPHA)).toBe("2026-11-01T00:00:00.000Z");
    expect(await offered(ALPHA)).toBe(false);
  });

  it("a change shows at once, even to a reader that had the old answer", async () => {
    await registeredButNeverSignedIn(ALPHA, ALICE);
    const publicReader = createSiteStore(dir); // like a second process holding its own index
    const before = withSite({ id: ALPHA, website: null }, await publicReader.get(ALPHA));
    expect(before.canOfferSiteCreation).toBe(true);
    await new Promise((r) => setTimeout(r, 20)); // so the folder's timestamp can move
    await signIn(ALICE);
    expect(await offered(ALPHA)).toBe(false);
    expect(withSite({ id: ALPHA, website: null }, await publicReader.get(ALPHA)).canOfferSiteCreation).toBe(false);
  });
});
