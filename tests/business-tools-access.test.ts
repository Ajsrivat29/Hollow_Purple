/**
 * Business tools are for the signed-in owner of that business only. Someone not
 * signed in, a user who owns nothing, and an owner naming another shop get nothing.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createToolsDoor, type ToolsDoor } from "@/lib/server/account/tools-door";
import { createAccountSessions, type AccountSessions } from "@/lib/server/account/session";
import { createAnalyticsStore } from "@/lib/server/analytics/store";
import { DEMO_OWNERS, seedDemo } from "@/lib/server/analytics/seed";
import { instantOf } from "@/lib/server/analytics/time";
import { HttpError } from "@/lib/server/sites/http";
import { createLimiter } from "@/lib/server/sites/limits";
import { createOtpService, normalizeContact } from "@/lib/server/sites/otp";
import { createSiteStore, type SiteStore } from "@/lib/server/sites/store";

const SECRET = "tools-door-test-secret-".repeat(3);
const [MARIA, SAM] = DEMO_OWNERS;
const BAKERY = "demo-liv-bakery";
const CAFE = "demo-mil-cafe";
const SALON = "demo-liv-salon";
const caller = { ip: "7.7.7.7" };

let dir: string;
let store: SiteStore;
let sessions: AccountSessions;
let door: ToolsDoor;
let logs: string[];

const hashOf = (email: string) => createOtpService({ secret: SECRET, sender: null }).contactHash(normalizeContact(email));
const signIn = (email: string, active?: string) => sessions.create({ contactHash: hashOf(email), email, active });
/** What a first sign-in makes for someone who owns no business: a user. */
const signInAsUser = (email: string) => sessions.create({ contactHash: hashOf(email), email, owner: false });
const refused = async (p: Promise<unknown>) => (await p.then(() => null, (e) => e)) as HttpError;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "essex-tools-door-"));
  logs = [];
  const clock = instantOf("2026-12-03", 18);
  const now = () => clock;
  store = createSiteStore(dir);
  sessions = createAccountSessions({ dir: path.join(dir, "account-sessions"), secret: SECRET, now });
  door = createToolsDoor({ store, sessions, limiter: createLimiter(now), log: (line) => logs.push(line) });
  await seedDemo({ store, analytics: createAnalyticsStore(path.join(dir, "analytics")), secret: SECRET, now: clock });
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("someone who is not signed in", () => {
  it("is refused with 401, and the request is never looked at", async () => {
    for (const token of [undefined, null, "", "not-a-real-session", "a".repeat(80)]) {
      const err = await refused(door.resolve(token, caller));
      expect(err.status, String(token)).toBe(401);
    }
    expect(logs.some((l) => l.includes("reason=not_signed_in"))).toBe(true);
  });

  it("owns nothing on the page either", async () => {
    expect(await door.owns(undefined, BAKERY)).toBe(false);
    expect(await door.owns("not-a-real-session", BAKERY)).toBe(false);
  });
});

describe("a user who owns no business", () => {
  it("is refused with 404 and logged, even with a valid session, and the session stays", async () => {
    const token = await signInAsUser("shopper@example.com");
    const err = await refused(door.resolve(token, caller));
    expect(err.status).toBe(404);
    expect(logs.some((l) => l.includes("reason=not_an_owner"))).toBe(true);
    expect(await door.owns(token, BAKERY)).toBe(false);
    expect(await door.owns(token, "local-the-able-baker-south-orange")).toBe(false);
    expect(await sessions.get(token)).not.toBeNull();
  });
});

describe("an owner", () => {
  it("may use the tools for the business the session works on", async () => {
    const token = await signIn(MARIA.email, BAKERY);
    const context = await door.resolve(token, caller);
    await expect(door.confirm(context, caller, BAKERY)).resolves.toBeUndefined();
    expect(await door.owns(token, BAKERY)).toBe(true);
  });

  it("may not name another owner's business: 404, and logged", async () => {
    const token = await signIn(MARIA.email, BAKERY);
    const context = await door.resolve(token, caller);
    const err = await refused(door.confirm(context, caller, SALON));
    expect(err.status).toBe(404);
    expect(logs.some((l) => l.includes("reason=other_business") && l.includes(`business=${SALON}`))).toBe(true);
    expect(await door.owns(token, SALON)).toBe(false);
  });

  it("is held to the one business the session works on, not any shop they could switch to", async () => {
    const token = await signIn(MARIA.email, BAKERY);
    const context = await door.resolve(token, caller);
    expect((await refused(door.confirm(context, caller, CAFE))).status).toBe(404);
    expect(await door.owns(token, CAFE)).toBe(false);
    expect(await door.owns(await signIn(MARIA.email, CAFE), CAFE)).toBe(true);
  });

  it("does not open another owner's tools for Sam either way", async () => {
    const token = await signIn(SAM.email, SALON);
    expect(await door.owns(token, SALON)).toBe(true);
    expect(await door.owns(token, BAKERY)).toBe(false);
  });

  it("loses access when the business is no longer theirs", async () => {
    const token = await signIn(SAM.email, SALON);
    await door.resolve(token, caller);
    await store.update(SALON, (r) => ({ ...r, claimedBy: null, claimVerifiedAt: null }));
    expect((await refused(door.resolve(token, caller))).status).toBe(401);
    expect(await door.owns(token, SALON)).toBe(false);
  });
});
