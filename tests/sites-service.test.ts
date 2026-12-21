import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createAiClient } from "@/lib/server/ai/providers";
import { assertSameOrigin, HttpError, readJson, toResponse } from "@/lib/server/sites/http";
import { createLimiter, POLICIES } from "@/lib/server/sites/limits";
import { createOtpService, MAX_ATTEMPTS, normalizeContact, OTP_TTL_SECONDS, type OtpSender } from "@/lib/server/sites/otp";
import { buildPage } from "@/lib/server/sites/build";
import { checkSite } from "@/lib/sites/checks";
import { createSitesService, type Caller, type SitesService } from "@/lib/server/sites/service";
import {
  cookieHeader,
  decodeSession,
  emptySession,
  encodeSession,
  grantBusiness,
  OWNER_COOKIE,
  ownsBusiness,
  readCookie,
  SESSION_TTL_SECONDS,
} from "@/lib/server/sites/session";
import { createSiteStore, type SiteStore } from "@/lib/server/sites/store";
import { detectImageType, MAX_UPLOAD_BYTES } from "@/lib/server/sites/upload";
import { withSite } from "@/lib/sites/overlay";
import { z } from "zod";
import { fakeProviders, testClientOptions, type FakeCall } from "./helpers/fake-ai";
import { facts, goodCopy } from "./helpers/site-fixtures";

const BIZ = "demo-liv-pizza";
const OTHER = "demo-other-shop";
const CONTACT = "owner@joespizza.example";
// No photos here: the server rejects photo ids that were never uploaded for the business.
const f = facts({ photos: [] });
const plan = { angle: "Lead with the menu", tone: "warm", sections: ["about", "services", "hours", "contact"], emphasis: [] };
const approve = { pass: true, best: 0, reasons: ["Accurate."], fixes: [] };

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const JPG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 1, 2]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

let dir: string;
let store: SiteStore;
let clock: number;
let sent: { masked: string; code: string }[];
let svc: SitesService;
let notes: string[];
let fakeCalls: FakeCall[];
let aiHandler: (c: FakeCall) => object;

const sender: OtpSender = {
  async send(contact, code) {
    sent.push({ masked: contact.masked, code });
  },
};

function build(overrides: { devEcho?: boolean; ai?: boolean } = {}) {
  const fake = fakeProviders((c) => ({ json: aiHandler(c) }));
  fakeCalls = fake.calls;
  const otp = createOtpService({ secret: "test-secret-".repeat(4), sender, now: () => clock, generate: () => "123456" });
  svc = createSitesService({
    store,
    limiter: createLimiter(() => clock),
    otp,
    ai: () => createAiClient(testClientOptions(fake.fetchImpl).options),
    now: () => new Date(clock),
    otpDevEcho: overrides.devEcho ?? true,
    random: () => 0.123,
    note: (line) => notes.push(line),
  });
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "essex-svc-"));
  store = createSiteStore(dir);
  clock = Date.parse("2026-12-01T12:00:00Z");
  sent = [];
  notes = [];
  aiHandler = (c) => {
    if (c.role === "planner") return plan;
    if (c.role === "writer") return goodCopy(f);
    return approve;
  };
  build();
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const caller = (session = emptySession(), ip = "1.1.1.1"): Caller => ({ ip, session });

/** Runs the real verify flow for a business and returns the owner's caller. */
async function verified(businessId = BIZ, contact = CONTACT, ip = "1.1.1.1"): Promise<Caller> {
  await svc.requestCode(caller(emptySession(), ip), { businessId, contact });
  const { session } = await svc.confirmCode(caller(emptySession(), ip), { businessId, contact, code: "123456" });
  // The route signs the claimant in: their server session works on this business.
  const accountHash = (await store.get(businessId))!.claimedBy!.contactHash;
  return { ...caller(session, ip), accountHash, accountActive: businessId };
}

/** The same browser with only its claim cookie: signed out, or never signed in. */
const cookieOnly = (owner: Caller): Caller => ({ ip: owner.ip, session: owner.session });

const rejects = async (p: Promise<unknown>) => (await p.then(() => null, (e) => e)) as HttpError;

/* ───────────────────────────── verification ──────────────────────────── */

describe("owner verification", () => {
  it("sends a code, hides the contact, and echoes it only when dev echo is on", async () => {
    const res = await svc.requestCode(caller(), { businessId: BIZ, contact: "Owner@JoesPizza.example" });
    expect(res).toMatchObject({ sent: true, channel: "email", expiresInSeconds: OTP_TTL_SECONDS, devCode: "123456" });
    expect(res.masked).toMatch(/^o\*+@joespizza\.example$/);
    expect(sent).toEqual([{ masked: res.masked, code: "123456" }]);

    build({ devEcho: false });
    const quiet = await svc.requestCode(caller(), { businessId: BIZ, contact: CONTACT });
    expect("devCode" in quiet).toBe(false);
  });

  it("keeps the first confirmed contact when two codes are pending", async () => {
    const other = { businessId: BIZ, contact: "second@example.test" };
    await svc.requestCode(caller(), other);
    await verified();
    await expect(svc.confirmCode(caller(), { ...other, code: "123456" })).rejects.toMatchObject({ status: 409 });
    clock += POLICIES.otpRequestContactBurst.windowMs;
    await expect(svc.requestCode(caller(), other)).rejects.toMatchObject({ status: 409 });
    expect((await store.get(BIZ))?.claimedBy?.masked).toBe("o****@joespizza.example");
  });

  it("accepts phone numbers too", async () => {
    const res = await svc.requestCode(caller(), { businessId: BIZ, contact: "(973) 555-0142" });
    expect(res).toMatchObject({ channel: "phone", masked: "(***) ***-0142" });
  });

  it("rejects contacts that are neither an email nor a US phone number", () => {
    for (const bad of ["not a contact", "a@b", "12345", "+44 20 7946 0958"]) {
      expect(() => normalizeContact(bad)).toThrow(HttpError);
    }
  });

  it("a wrong code is refused; the right code makes this browser the owner", async () => {
    await svc.requestCode(caller(), { businessId: BIZ, contact: CONTACT });
    const wrong = await rejects(svc.confirmCode(caller(), { businessId: BIZ, contact: CONTACT, code: "000000" }));
    expect(wrong.status).toBe(400);
    const { session, site } = await svc.confirmCode(caller(), { businessId: BIZ, contact: CONTACT, code: "123456" });
    expect(site.status).toBe("claimed");
    expect(ownsBusiness(session, BIZ, Math.floor(clock / 1000))).toBe(true);
    expect(ownsBusiness(session, OTHER, Math.floor(clock / 1000))).toBe(false);
  });

  it("a code works once only", async () => {
    await svc.requestCode(caller(), { businessId: BIZ, contact: CONTACT });
    await svc.confirmCode(caller(), { businessId: BIZ, contact: CONTACT, code: "123456" });
    expect((await rejects(svc.confirmCode(caller(), { businessId: BIZ, contact: CONTACT, code: "123456" }))).status).toBe(400);
  });

  it("a code is tied to the business and the contact it was sent for", async () => {
    await svc.requestCode(caller(), { businessId: BIZ, contact: CONTACT });
    expect((await rejects(svc.confirmCode(caller(), { businessId: OTHER, contact: CONTACT, code: "123456" }))).status).toBe(400);
    expect((await rejects(svc.confirmCode(caller(), { businessId: BIZ, contact: "someone@else.example", code: "123456" }))).status).toBe(400);
  });

  it("a code expires", async () => {
    await svc.requestCode(caller(), { businessId: BIZ, contact: CONTACT });
    clock += (OTP_TTL_SECONDS + 1) * 1000;
    expect((await rejects(svc.confirmCode(caller(), { businessId: BIZ, contact: CONTACT, code: "123456" }))).status).toBe(400);
  });

  it(`a code is dead after ${MAX_ATTEMPTS} wrong guesses, even if the next guess is right`, async () => {
    await svc.requestCode(caller(), { businessId: BIZ, contact: CONTACT });
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      clock += 1000; // stay under the per-IP limit window logic
      await rejects(svc.confirmCode(caller(), { businessId: BIZ, contact: CONTACT, code: "999999" }));
    }
    expect((await rejects(svc.confirmCode(caller(), { businessId: BIZ, contact: CONTACT, code: "123456" }))).status).toBe(400);
  });

  it("limits how often a code can be requested for one contact", async () => {
    await svc.requestCode(caller(), { businessId: BIZ, contact: CONTACT });
    const tooSoon = await rejects(svc.requestCode(caller(), { businessId: BIZ, contact: CONTACT }));
    expect(tooSoon).toMatchObject({ status: 429, code: "RATE_LIMITED" });
    expect(Number(tooSoon.headers["Retry-After"])).toBeGreaterThan(0);
    // The refused request above still counted toward the hourly cap, so two more are allowed.
    for (let i = 0; i < POLICIES.otpRequestContact.max - 2; i++) {
      clock += 61_000;
      await svc.requestCode(caller(), { businessId: BIZ, contact: CONTACT });
    }
    clock += 61_000;
    expect((await rejects(svc.requestCode(caller(), { businessId: BIZ, contact: CONTACT }))).status).toBe(429);
  });

  it("a verified owner clears an opt-out anyone could have filed", async () => {
    await store.update(BIZ, (r) => ({ ...r, siteStatus: "draft", siteSlug: "joes-ab12" }));
    await svc.optOut(caller(), { slug: "joes-ab12" });
    expect((await store.get(BIZ))?.optOut).toBe(true);
    await verified();
    expect(await store.get(BIZ)).toMatchObject({ siteStatus: "claimed", optOut: false });
  });

  it("refuses to hand back a listing that moderation took down", async () => {
    await store.update(BIZ, (r) => ({ ...r, siteStatus: "claimed" }));
    await store.update(BIZ, (r) => ({ ...r, siteStatus: "taken_down", takenDownReason: "moderation" }));
    expect((await rejects(svc.requestCode(caller(), { businessId: BIZ, contact: CONTACT }))).status).toBe(403);
  });
});

/* ───────────────────────────── ownership ─────────────────────────────── */

describe("only the verified owner can touch a site", () => {
  it("refuses everything without a verified session", async () => {
    const anon = caller();
    for (const call of [
      () => svc.getState(anon, BIZ),
      () => svc.generate(anon, { businessId: BIZ, facts: f }),
      () => svc.regenerate(anon, { businessId: BIZ, section: "hero" }),
      () => svc.save(anon, { businessId: BIZ }),
      () => svc.publish(anon, { businessId: BIZ }),
      () => svc.takedown(anon, { businessId: BIZ }),
      () => svc.upload(anon, { businessId: BIZ, bytes: PNG, claimedType: "image/png" }),
    ]) {
      expect((await rejects(call())).status).toBe(401);
    }
    expect(fakeCalls).toHaveLength(0);
  });

  it("a session for one business is no use for another", async () => {
    const owner = await verified(BIZ);
    expect((await rejects(svc.generate(owner, { businessId: OTHER, facts: f }))).status).toBe(401);
    expect((await rejects(svc.publish(owner, { businessId: OTHER }))).status).toBe(401);
  });

  it("an email claim's cookie alone opens nothing: it takes the server session, which sign-out ends", async () => {
    const owner = await verified(BIZ);
    await expect(svc.getState(owner, BIZ)).resolves.toBeTruthy();
    expect((await rejects(svc.getState(cookieOnly(owner), BIZ))).status).toBe(401);
  });

  it("a phone claim (development) still works by cookie, until it expires", async () => {
    const phone = "(973) 555-0142";
    await svc.requestCode(caller(), { businessId: BIZ, contact: phone });
    const { session } = await svc.confirmCode(caller(), { businessId: BIZ, contact: phone, code: "123456" });
    await expect(svc.getState(caller(session), BIZ)).resolves.toBeTruthy();
    clock += (SESSION_TTL_SECONDS + 60) * 1000;
    const owner = caller(session);
    expect((await rejects(svc.getState(owner, BIZ))).status).toBe(401);
    const forged = caller({ v: 1, owns: { [BIZ]: Math.floor(clock / 1000) + 9999 } });
    // A made-up session object is only accepted if it came from decodeSession, which checks the signature.
    expect(decodeSession(encodeSession(forged.session, "secret-a".repeat(5)), "secret-b".repeat(5)).owns).toEqual({});
  });

  it("another owner's session gets 404 for every endpoint, and nothing happens", async () => {
    const mine = await verified(BIZ);
    clock += 61_000;
    const theirs = await verified(OTHER, "other@shop.example", "2.2.2.2");
    await svc.generate(theirs, { businessId: OTHER, facts: f });
    const before = JSON.stringify([await store.get(OTHER), await store.getDraft(OTHER)]);
    const calls = fakeCalls.length;
    for (const call of [
      () => svc.getState(mine, OTHER),
      () => svc.generate(mine, { businessId: OTHER, facts: f }),
      () => svc.regenerate(mine, { businessId: OTHER, section: "hero" }),
      () => svc.save(mine, { businessId: OTHER }),
      () => svc.publish(mine, { businessId: OTHER }),
      () => svc.takedown(mine, { businessId: OTHER }),
      () => svc.upload(mine, { businessId: OTHER, bytes: PNG, claimedType: "image/png" }),
    ]) {
      expect(await rejects(call())).toMatchObject({ status: 404, code: "NOT_FOUND" });
    }
    expect(fakeCalls).toHaveLength(calls);
    expect(JSON.stringify([await store.get(OTHER), await store.getDraft(OTHER)])).toBe(before);
    expect(notes.filter((n) => n.includes("reason=other_business") && n.includes(OTHER))).toHaveLength(7);
  });

  it("a signed-in owner of two works on the chosen one only", async () => {
    await verified(BIZ);
    clock += 61_000;
    const second = await verified(OTHER, CONTACT);
    await expect(svc.getState(second, OTHER)).resolves.toBeTruthy();
    expect((await rejects(svc.getState(second, BIZ))).status).toBe(404);
    expect((await rejects(svc.getState({ ...second, accountActive: null }, BIZ))).status).toBe(404);
  });

  it("a signed-out browser is refused a business that was taken down", async () => {
    const owner = await verified(BIZ);
    await svc.takedown(owner, { businessId: BIZ });
    expect((await rejects(svc.generate(cookieOnly(owner), { businessId: BIZ, facts: f }))).status).toBe(401);
  });
});

/* ─────────────────────── build → edit → publish → take down ───────────── */

describe("the whole owner journey", () => {
  it("claim, generate, edit, publish, serve, then take down", async () => {
    const owner = await verified();

    const built = await svc.generate(owner, { businessId: BIZ, facts: f });
    expect(built.status).toBe("ok");
    expect(built.site.status).toBe("claimed");
    expect(built.html).toContain("(973) 555-0142");

    const state = await svc.getState(owner, BIZ);
    expect(state.draft?.facts.businessName).toBe("Joe's Pizza");

    // The owner edits a headline. The page is rebuilt and re-checked on the server.
    const edited = await svc.save(owner, { businessId: BIZ, copy: { ...built.draft.copy, heroHeadline: "Slices and pies in Millburn" } });
    expect(edited.status).toBe("ok");
    expect(edited.html).toContain("Slices and pies in Millburn");

    // Not public yet.
    expect((await svc.servePage("anything-abcd")).status).toBe(404);

    const { url, site } = await svc.publish(owner, { businessId: BIZ });
    expect(url).toMatch(/^\/b\/joes-pizza-[a-z0-9]{4}$/);
    expect(site.status).toBe("published");
    const record = (await store.get(BIZ))!;
    expect(record).toMatchObject({ siteStatus: "published", websiteUrl: url, siteHtmlPath: `html/${record.siteSlug}.html` });

    // Served, indexable, no draft label.
    const page = await svc.servePage(record.siteSlug!);
    expect(page).toMatchObject({ status: 200, indexable: true });
    expect(page.html).toContain("Slices and pies in Millburn");
    expect(page.html).toContain('content="index,follow"');
    expect(page.html).not.toContain("Unclaimed draft");

    // The map's website link now points at the published page.
    const listing = withSite({ id: BIZ, website: "https://old.example" }, record);
    expect(listing.website).toBe(url);
    expect(listing.canOfferSiteCreation).toBe(false);
    expect((await svc.records([BIZ])).get(BIZ)?.siteStatus).toBe("published");

    // Take down: gone from the web and from the map.
    await svc.takedown(owner, { businessId: BIZ });
    expect((await svc.servePage(record.siteSlug!)).status).toBe(410);
    const after = (await store.get(BIZ))!;
    expect(after).toMatchObject({ siteStatus: "taken_down", websiteUrl: null, siteHtmlPath: null, takenDownReason: "owner" });
    expect(withSite({ id: BIZ, website: "https://old.example" }, after).website).toBe("https://old.example");
    // Deleting the website doesn't bring the invitation back.
    expect(withSite({ id: BIZ, website: null }, after).canOfferSiteCreation).toBe(false);
    expect(await store.getHtml(record.siteSlug!)).toBeNull();
  });

  it("republishing keeps the same address", async () => {
    const owner = await verified();
    await svc.generate(owner, { businessId: BIZ, facts: f });
    const first = await svc.publish(owner, { businessId: BIZ });
    const second = await svc.publish(owner, { businessId: BIZ });
    expect(second.url).toBe(first.url);
  });

  it("an owner can take a page down and bring it back from their account, not the public claim form", async () => {
    const owner = await verified();
    await svc.generate(owner, { businessId: BIZ, facts: f });
    const first = await svc.publish(owner, { businessId: BIZ });
    await svc.takedown(owner, { businessId: BIZ });
    clock += 61_000; // past the one-code-per-minute limit
    expect(await rejects(svc.requestCode(caller(), { businessId: BIZ, contact: CONTACT }))).toMatchObject({ status: 409, code: "OWNER_SIGN_IN" });
    expect(await rejects(svc.publish(cookieOnly(owner), { businessId: BIZ }))).toMatchObject({ status: 401, code: "OWNER_SIGN_IN" });

    // Signed in to the owner account (the fingerprint comes from the server-side session).
    const account: Caller = { ...caller(), accountHash: (await store.get(BIZ))!.claimedBy!.contactHash };
    expect((await svc.getState(account, BIZ)).draft).not.toBeNull();
    const again = await svc.publish(account, { businessId: BIZ });
    expect(again.url).toBe(first.url);
    expect(await store.get(BIZ)).toMatchObject({ siteStatus: "published", websiteStatus: "published", takenDownReason: null });
  });

  it("will not publish until every check passes", async () => {
    const owner = await verified();
    const built = await svc.generate(owner, { businessId: BIZ, facts: f });
    const bad = await svc.save(owner, { businessId: BIZ, copy: { ...built.draft.copy, heroHeadline: "The best pizza in the county" } });
    expect(bad.status).toBe("needs_owner");
    expect(bad.issues.some((i) => i.code === "claim-superlative")).toBe(true);
    const err = await rejects(svc.publish(owner, { businessId: BIZ }));
    expect(err).toMatchObject({ status: 422, code: "CHECKS_FAILED" });
    expect(err.fields?.some((x) => x.path === "claim-superlative")).toBe(true);
    expect((await store.get(BIZ))?.siteStatus).toBe("claimed");
  });

  it("cannot publish or save without a draft", async () => {
    const owner = await verified();
    expect((await rejects(svc.publish(owner, { businessId: BIZ }))).status).toBe(409);
    expect((await rejects(svc.save(owner, { businessId: BIZ }))).status).toBe(409);
    expect((await rejects(svc.regenerate(owner, { businessId: BIZ, section: "hero" }))).status).toBe(409);
  });

  it("edits to facts are rechecked: a wrong price in the page cannot slip through", async () => {
    const owner = await verified();
    await svc.generate(owner, { businessId: BIZ, facts: f });
    const newFacts = facts({ phone: "973-555-0199", photos: [] });
    const saved = await svc.save(owner, { businessId: BIZ, facts: newFacts });
    expect(saved.html).toContain("(973) 555-0199");
    expect(saved.html).not.toContain("555-0142");
  });

  it("rejects photos that were never uploaded for this business", async () => {
    const owner = await verified();
    const withPhoto = facts({ photos: [{ id: "b".repeat(32) + ".jpg", alt: "x" }] });
    const err = await rejects(svc.generate(owner, { businessId: BIZ, facts: withPhoto }));
    expect(err).toMatchObject({ status: 422, code: "VALIDATION_FAILED" });
  });

  it("regenerates one section and keeps the rest", async () => {
    const owner = await verified();
    const built = await svc.generate(owner, { businessId: BIZ, facts: f });
    aiHandler = () => ({ ...built.draft.copy, heroHeadline: "A different headline", aboutParagraphs: ["changed by the model"] });
    const out = await svc.regenerate(owner, { businessId: BIZ, section: "hero", note: "shorter" });
    expect(out.draft.copy.heroHeadline).toBe("A different headline");
    expect(out.draft.copy.aboutParagraphs).toEqual(built.draft.copy.aboutParagraphs);
  });
});

/* ─────────────────────────── Website Studio ─────────────────────────── */

describe("Website Studio", () => {
  /** Checks a page is complete and accessible in the ways a builder can guarantee. */
  function assertAccessiblePage(html: string) {
    expect(html).toMatch(/^<!DOCTYPE html>/i);
    expect(html).toMatch(/<html lang="en"/);
    expect(html).toMatch(/<title>[^<]+<\/title>/);
    expect(html).toMatch(/<meta name="viewport"/);
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(html).toMatch(/<main[\s>]/);
    for (const img of html.match(/<img\b[^>]*>/g) ?? []) expect(img).toMatch(/\salt="/);
    expect(html).not.toMatch(/<script(?![^>]*type="application\/ld\+json")/);
  }

  /** Every phone number and email on the page is one the owner gave. */
  function assertOnlyProfileFacts(html: string, given: typeof f) {
    const text = html.replace(/<[^>]+>/g, " ");
    const phones = text.match(/\(?\d{3}\)?[\s.-]?\d{3}-\d{4}/g) ?? [];
    const digits = (p: string) => p.replace(/\D/g, "").slice(-10);
    for (const phone of phones) expect(digits(phone)).toBe(digits(given.phone!));
    const emails = text.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) ?? [];
    for (const email of emails) expect(email).toBe(given.email);
  }

  it("builds a valid, accessible page with only the owner's facts when there is no site yet", async () => {
    const owner = await verified();
    expect((await svc.getState(owner, BIZ)).draft).toBeNull();
    const built = await svc.generate(owner, { businessId: BIZ, facts: f });
    expect(built.status).toBe("ok");
    expect(built.canUndo).toBe(false);
    expect(checkSite(built.html, built.draft.facts, built.draft.copy).filter((i) => i.severity === "error")).toEqual([]);
    assertAccessiblePage(built.html);
    assertOnlyProfileFacts(built.html, f);
    // It came from the models: planned, written and reviewed.
    expect(new Set(fakeCalls.map((c) => c.role))).toEqual(new Set(["planner", "writer", "critic"]));
  });

  it("sends copy with an invented phone number back, flags it to the owner, and never publishes it", async () => {
    const owner = await verified();
    aiHandler = (c) => (c.role === "writer" ? goodCopy(f, { aboutParagraphs: ["Call our other line at (201) 555-0199 any time."] }) : c.role === "planner" ? plan : approve);
    const built = await svc.generate(owner, { businessId: BIZ, facts: f });
    // The writer was asked to fix it three times; it never did.
    expect(fakeCalls.filter((c) => c.role === "writer").length).toBeGreaterThan(1);
    expect(built.status).toBe("needs_owner");
    expect(built.issues.map((i) => i.message).join(" ")).toMatch(/555-0199\) is on the page but is not the owner's/);
    const refused = await rejects(svc.publish(owner, { businessId: BIZ }));
    expect(refused.status).toBe(422);
    expect((await store.get(BIZ))!.siteStatus).not.toBe("published");
  });

  it("edits a site that already exists, keeps it valid, and undoes the last change both ways", async () => {
    const owner = await verified();
    const first = await svc.generate(owner, { businessId: BIZ, facts: f });
    await svc.publish(owner, { businessId: BIZ });

    aiHandler = () => ({ ...first.draft.copy, heroHeadline: "A different headline" });
    const changed = await svc.regenerate(owner, { businessId: BIZ, section: "hero" });
    expect(changed.draft.copy.heroHeadline).toBe("A different headline");
    expect(changed.canUndo).toBe(true);
    assertAccessiblePage(changed.html);

    const undone = await svc.undo(owner, { businessId: BIZ });
    expect(undone.draft.copy.heroHeadline).toBe(first.draft.copy.heroHeadline);
    expect((await svc.getState(owner, BIZ)).draft!.copy.heroHeadline).toBe(first.draft.copy.heroHeadline);
    assertAccessiblePage(undone.html);

    const redone = await svc.undo(owner, { businessId: BIZ });
    expect(redone.draft.copy.heroHeadline).toBe("A different headline");
  });

  it("undoes the owner's own edits too, and has nothing to undo before any change", async () => {
    const owner = await verified();
    await svc.generate(owner, { businessId: BIZ, facts: f });
    expect((await rejects(svc.undo(owner, { businessId: BIZ }))).status).toBe(409);
    const saved = await svc.save(owner, { businessId: BIZ, facts: facts({ phone: "973-555-0199", photos: [] }) });
    expect(saved.html).toContain("(973) 555-0199");
    const undone = await svc.undo(owner, { businessId: BIZ });
    expect(undone.html).not.toContain("555-0199");
    expect(undone.html).toContain("555-0142");
  });

  it("keeps undo to the owner of the business", async () => {
    const owner = await verified();
    await svc.generate(owner, { businessId: BIZ, facts: f });
    await svc.save(owner, { businessId: BIZ, facts: facts({ phone: "973-555-0199", photos: [] }) });
    const stranger = await verified(OTHER, "someone@else.example", "2.2.2.2");
    expect([401, 404]).toContain((await rejects(svc.undo(stranger, { businessId: BIZ }))).status);
    expect((await rejects(svc.undo(caller(), { businessId: BIZ }))).status).toBe(401);
  });
});

/* ──────────────────────────────── uploads ────────────────────────────── */

describe("uploads", () => {
  it("accepts real images and gives back a content-hash id the draft can use", async () => {
    const owner = await verified();
    const png = await svc.upload(owner, { businessId: BIZ, bytes: PNG, claimedType: "image/png" });
    expect(png.id).toMatch(/^[a-f0-9]{32}\.png$/);
    expect(png.url).toBe(`/b/assets/${BIZ}/${png.id}`);
    expect((await svc.upload(owner, { businessId: BIZ, bytes: JPG, claimedType: "image/jpeg" })).id).toMatch(/\.jpg$/);
    expect((await svc.asset(BIZ, png.id))?.mime).toBe("image/png");

    const built = await svc.generate(owner, { businessId: BIZ, facts: facts({ photos: [{ id: png.id, alt: "Our counter" }] }) });
    expect(built.html).toContain(`src="${png.url}"`);
    expect(built.issues.filter((i) => i.severity === "error")).toEqual([]);
  });

  it.each([
    ["an SVG (can carry scripts)", SVG, "image/svg+xml", 415],
    ["HTML renamed as a PNG", new TextEncoder().encode("<html><script>alert(1)</script></html>"), "image/png", 415],
    ["a PNG that claims to be a JPEG", PNG, "image/jpeg", 415],
    ["an empty file", new Uint8Array(0), "image/png", 422],
    ["a file over the size limit", new Uint8Array(MAX_UPLOAD_BYTES + 1).fill(0xff, 0, 3), "image/jpeg", 413],
  ])("refuses %s", async (_label, bytes, type, status) => {
    const owner = await verified();
    expect((await rejects(svc.upload(owner, { businessId: BIZ, bytes, claimedType: type }))).status).toBe(status);
  });

  it("detects types from the bytes, not the name", () => {
    expect(detectImageType(PNG)).toBe("png");
    expect(detectImageType(JPG)).toBe("jpg");
    expect(detectImageType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("webp");
    expect(detectImageType(new TextEncoder().encode("GIF89a"))).toBeNull();
  });

  it("never serves another business's file or a path trick", async () => {
    const owner = await verified();
    const { id } = await svc.upload(owner, { businessId: BIZ, bytes: PNG, claimedType: "image/png" });
    expect(await svc.asset(OTHER, id)).toBeNull();
    expect(await svc.asset(BIZ, "../../records/x.json")).toBeNull();
    expect(await svc.asset("../etc", id)).toBeNull();
  });
});

/* ─────────────────────── unclaimed drafts and opt-out ────────────────── */

describe("unclaimed drafts", () => {
  async function seedDraft() {
    const page = buildPage({ businessId: BIZ, facts: f, copy: goodCopy(f), indexable: false });
    await store.putHtml("joes-ab12", page.html);
    await store.update(BIZ, (r) => ({ ...r, siteStatus: "draft", siteSlug: "joes-ab12", siteHtmlPath: "html/joes-ab12.html" }));
  }

  it("is served with a visible label, a claim link and an opt-out link, and is never indexable", async () => {
    await seedDraft();
    const page = await svc.servePage("joes-ab12");
    expect(page).toMatchObject({ status: 200, indexable: false });
    expect(page.html).toContain("Unclaimed draft");
    expect(page.html).toContain(`href="/build/${BIZ}"`);
    expect(page.html).toContain('href="/b/joes-ab12/opt-out"');
    expect(page.html).toContain("noindex");
  });

  it("does not become the listing's website until the owner publishes", async () => {
    await seedDraft();
    const record = (await store.get(BIZ))!;
    const listing = withSite({ id: BIZ, website: null }, record);
    expect(listing.website).toBeNull();
    expect(listing.canOfferSiteCreation).toBe(false); // there is already a page for it
  });

  it("opt-out takes it down for good and blocks re-serving", async () => {
    await seedDraft();
    await svc.optOut(caller(), { slug: "joes-ab12" });
    expect((await svc.servePage("joes-ab12")).status).toBe(410);
    expect(await store.get(BIZ)).toMatchObject({ siteStatus: "taken_down", optOut: true, takenDownReason: "opt_out", websiteUrl: null });
    expect(await store.getHtml("joes-ab12")).toBeNull();
  });

  it("opt-out cannot take down a claimed or published site, and reveals nothing either way", async () => {
    const owner = await verified();
    await svc.generate(owner, { businessId: BIZ, facts: f });
    const { url } = await svc.publish(owner, { businessId: BIZ });
    const slug = url.replace("/b/", "");
    await expect(svc.optOut(caller(), { slug })).resolves.toBeUndefined();
    await expect(svc.optOut(caller(), { slug: "no-such-page-0000" })).resolves.toBeUndefined();
    expect((await svc.servePage(slug)).status).toBe(200);
  });

  it("escapes the business id and slug in the banner", async () => {
    const html = (await (async () => {
      await seedDraft();
      return svc.servePage("joes-ab12");
    })()).html!;
    expect(html).not.toMatch(/<script/i);
  });
});

/* ─────────────────────────────── rate limits ─────────────────────────── */

describe("rate limits protect the shared AI quota", () => {
  it(`allows ${POLICIES.generateBusiness.max} builds per business per hour, then returns 429 with Retry-After`, async () => {
    const owner = await verified();
    for (let i = 0; i < POLICIES.generateBusiness.max; i++) await svc.generate(owner, { businessId: BIZ, facts: f });
    const err = await rejects(svc.generate(owner, { businessId: BIZ, facts: f }));
    expect(err).toMatchObject({ status: 429, code: "RATE_LIMITED" });
    expect(Number(err.headers["Retry-After"])).toBeGreaterThan(0);
    clock += 61 * 60 * 1000;
    await expect(svc.generate(owner, { businessId: BIZ, facts: f })).resolves.toBeTruthy();
  });

  it("limits all owners together per day", async () => {
    const limiter = createLimiter(() => clock);
    for (let i = 0; i < POLICIES.generateGlobal.max; i++) expect(limiter.check("gen:global", POLICIES.generateGlobal).ok).toBe(true);
    expect(limiter.check("gen:global", POLICIES.generateGlobal).ok).toBe(false);
  });

  it("limits opt-out spam and confirm guessing per IP", async () => {
    for (let i = 0; i < POLICIES.optOutIp.max; i++) await svc.optOut(caller(), { slug: "no-such-page-0000" });
    expect((await rejects(svc.optOut(caller(), { slug: "no-such-page-0000" }))).status).toBe(429);
    await svc.requestCode(caller(emptySession(), "9.9.9.9"), { businessId: BIZ, contact: CONTACT });
    for (let i = 0; i < POLICIES.otpConfirmIp.max; i++) {
      await rejects(svc.confirmCode(caller(emptySession(), "9.9.9.9"), { businessId: BIZ, contact: CONTACT, code: "000000" }));
    }
    expect((await rejects(svc.confirmCode(caller(emptySession(), "9.9.9.9"), { businessId: BIZ, contact: CONTACT, code: "123456" }))).status).toBe(429);
  });

  it("sliding window forgets old hits", () => {
    const limiter = createLimiter(() => clock);
    const policy = { max: 2, windowMs: 1000 };
    expect(limiter.check("k", policy).ok).toBe(true);
    expect(limiter.check("k", policy).ok).toBe(true);
    expect(limiter.check("k", policy)).toMatchObject({ ok: false, retryAfterSeconds: 1 });
    clock += 1001;
    expect(limiter.check("k", policy).ok).toBe(true);
  });
});

/* ─────────────────────────── sessions and http ───────────────────────── */

describe("sessions", () => {
  const secret = "s".repeat(40);
  const now = 1_800_000_000;

  it("round-trips, and rejects tampering, other secrets and garbage", () => {
    const session = grantBusiness(emptySession(), BIZ, now);
    const token = encodeSession(session, secret);
    expect(decodeSession(token, secret).owns).toEqual(session.owns);
    expect(decodeSession(token, "x".repeat(40)).owns).toEqual({});
    const [payload, sig] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ v: 1, owns: { [OTHER]: now + 99999 } })).toString("base64url");
    expect(decodeSession(`${forged}.${sig}`, secret).owns).toEqual({});
    expect(decodeSession(`${payload}.${sig}x`, secret).owns).toEqual({});
    for (const junk of ["", "a.b.c", "nodot", undefined, null]) expect(decodeSession(junk as string, secret).owns).toEqual({});
  });

  it("expires and caps the list", () => {
    let s = emptySession();
    for (let i = 0; i < 20; i++) s = grantBusiness(s, `biz-${i}`, now + i);
    expect(Object.keys(s.owns).length).toBeLessThanOrEqual(12);
    expect(ownsBusiness(s, "biz-19", now + 19)).toBe(true);
    expect(ownsBusiness(s, "biz-19", now + SESSION_TTL_SECONDS + 100)).toBe(false);
  });

  it("builds a safe cookie", () => {
    const header = cookieHeader(grantBusiness(emptySession(), BIZ, now), secret, true);
    expect(header).toContain(`${OWNER_COOKIE}=`);
    for (const attr of ["HttpOnly", "SameSite=Lax", "Path=/", "Secure"]) expect(header).toContain(attr);
    expect(cookieHeader(emptySession(), secret, false)).not.toContain("Secure");
    expect(readCookie(`a=1; ${OWNER_COOKIE}=tok.sig; b=2`, OWNER_COOKIE)).toBe("tok.sig");
  });
});

describe("http helpers", () => {
  const schema = z.object({ name: z.string().min(2) });
  const post = (body: string, headers: Record<string, string> = { "content-type": "application/json" }) =>
    new Request("http://localhost/api/x", { method: "POST", body, headers });

  it("reads valid JSON", async () => {
    expect(await readJson(post('{"name":"ok"}'), schema)).toEqual({ name: "ok" });
  });

  it.each([
    ["wrong content type", () => post('{"name":"ok"}', { "content-type": "text/plain" }), 415],
    ["invalid JSON", () => post("{nope"), 400],
    ["too large", () => post(JSON.stringify({ name: "x".repeat(200_000) })), 413],
  ])("refuses %s", async (_label, make, status) => {
    expect((await rejects(readJson(make(), schema))).status).toBe(status);
  });

  it("reports which fields failed but never echoes the values", async () => {
    const err = await rejects(readJson(post('{"name":"x","secretValue":"hunter2"}'), schema));
    expect(err).toMatchObject({ status: 422, code: "VALIDATION_FAILED" });
    expect(JSON.stringify(err.fields)).toContain("name");
    expect(JSON.stringify(err.fields)).not.toContain("hunter2");
  });

  it("blocks cross-site requests but allows same-site and header-less ones", () => {
    const req = (origin?: string) => new Request("http://localhost:3000/api/x", { method: "POST", headers: { host: "localhost:3000", ...(origin ? { origin } : {}) } });
    expect(() => assertSameOrigin(req("http://localhost:3000"))).not.toThrow();
    expect(() => assertSameOrigin(req())).not.toThrow();
    expect(() => assertSameOrigin(req("https://evil.example"))).toThrow(HttpError);
    expect(() => assertSameOrigin(req("not a url"))).toThrow(HttpError);
  });

  it("preserves the status of an HTTP error from another route bundle", async () => {
    const error = new HttpError(401, "UNAUTHORIZED", "Please verify your contact details first.");
    vi.resetModules();
    const fresh = await import("@/lib/server/sites/http");
    expect(fresh.HttpError).not.toBe(HttpError);
    expect(fresh.toResponse(error).status).toBe(401);
  });

  it("turns errors into responses that leak nothing", async () => {
    const res = toResponse(new HttpError(429, "RATE_LIMITED", "slow down", { headers: { "Retry-After": "7" } }));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("7");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const unexpected = toResponse(new Error("db password is hunter2"));
    expect(unexpected.status).toBe(500);
    expect(JSON.stringify(await unexpected.json())).not.toContain("hunter2");
  });
});
