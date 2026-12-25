/**
 * The door to Amicable, end to end with made-up owners: each owner reaches only
 * their own business, what they save survives a restart, a released claim takes
 * the data with it, and customers reach only what may be public. No model is
 * ever called.
 */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { releaseClaim } from "@/lib/server/account/claims";
import { createAccountSessions, ACCOUNT_COOKIE, type AccountSessions } from "@/lib/server/account/session";
import { amicableBusinessId } from "@/lib/server/amicable/ids";
import { hoursFrom, profileFields } from "@/lib/server/amicable/profile";
import { createAmicableService, type AmicableService } from "@/lib/server/amicable/service";
import { DEMO_OWNERS, seedDemo } from "@/lib/server/analytics/seed";
import { createAnalyticsStore, type AnalyticsStore } from "@/lib/server/analytics/store";
import { createLimiter } from "@/lib/server/sites/limits";
import { createOtpService, normalizeContact } from "@/lib/server/sites/otp";
import { createSiteStore, type SiteStore } from "@/lib/server/sites/store";
import type { MeResponse } from "@/amicable-embedded/shared/platformTypes";

const SECRET = "amicable-door-test-secret-".repeat(3);
const ORIGIN = "http://localhost:3000";
const [MARIA, SAM] = DEMO_OWNERS;
const BAKERY = "demo-liv-bakery";
const SALON = "demo-liv-salon";

const LISTING = {
  name: "Hearth & Crumb Bakery",
  kind: "Bakery",
  categoryId: "cafes",
  town: "Livingston",
  address: "61 S Livingston Ave, Livingston, NJ 07039",
  phone: "(973) 555-0102",
  hours: ["Monday: 7:00 AM – 6:00 PM", "Sunday: Closed"],
  about: "Small-batch sourdough and seasonal pies.",
};

let dir: string;
let store: SiteStore;
let analytics: AnalyticsStore;
let sessions: AccountSessions;
let lines: string[];
let door: AmicableService;
let maria: string;
let sam: string;

const hashOf = (email: string) => createOtpService({ secret: SECRET, sender: null }).contactHash(normalizeContact(email));
const signIn = (owner: (typeof DEMO_OWNERS)[number], business: string = owner.businesses[0]) =>
  sessions.create({ contactHash: hashOf(owner.email), email: owner.email, active: business });

function open(options: { claimReview?: boolean; limiter?: ReturnType<typeof createLimiter> } = {}) {
  return createAmicableService({
    store,
    sessions,
    analytics,
    limiter: options.limiter ?? createLimiter(Date.now),
    dataDir: dir,
    claimReview: options.claimReview ?? false,
    mailer: null,
    appUrl: ORIGIN,
    listing: async (businessId) => (businessId === SALON ? { ...LISTING, name: "Willow & Shear Hair Studio", categoryId: "salons" } : LISTING),
    log: (line) => lines.push(line),
  });
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "essex-amicable-"));
  store = createSiteStore(dir);
  analytics = createAnalyticsStore(path.join(dir, "analytics"), () => undefined);
  sessions = createAccountSessions({ dir: path.join(dir, "account-sessions"), secret: SECRET });
  lines = [];
  await seedDemo({ store, analytics, secret: SECRET, now: Date.now() });
  maria = await signIn(MARIA);
  sam = await signIn(SAM);
  door = open();
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function request(url: string, token: string | null, init: { method?: string; body?: unknown; origin?: string | null } = {}) {
  const headers = new Headers({ host: "localhost:3000" });
  if (token) headers.set("cookie", `${ACCOUNT_COOKIE}=${token}`);
  const method = init.method ?? (init.body === undefined ? "GET" : "POST");
  const origin = init.origin === undefined ? (method === "GET" ? null : ORIGIN) : init.origin;
  if (origin) headers.set("origin", origin);
  if (init.body !== undefined) headers.set("content-type", "application/json");
  return new Request(`${ORIGIN}${url}`, { method, headers, ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }) });
}

const read = async <T>(res: Response) => (await res.json()) as T;
const me = async (token: string) => read<MeResponse>(await door.me(request("/api/amicable/me", token)));
const api = (businessId: string, suffix: string) => `/api/b/${amicableBusinessId(businessId)}${suffix}`;
const tasks = async (token: string, businessId: string) =>
  (await read<{ title: string }[]>(await door.owner(request(api(businessId, "/tasks"), token)))).map((t) => t.title);
const addTask = (token: string, businessId: string, title: string) => door.owner(request(api(businessId, "/tasks"), token, { body: { title } }));

describe("an owner's workspace", () => {
  it("counts limits in the shared database, as the live site does", async () => {
    // With a shared store the limiter's in-memory calls refuse (503), so the door must use the async ones.
    const keys: string[] = [];
    const shared = { secret: SECRET, store: { check: async (key: string) => (keys.push(key), { ok: true as const }) } };
    door = open({ limiter: createLimiter(Date.now, undefined, shared) });
    expect((await door.me(request("/api/amicable/me", maria))).status).toBe(200);
    expect((await addTask(maria, BAKERY, "Order flour")).status).toBeLessThan(300);
    expect((await door.visitor(request("/api/public/nobody-here", null))).status).toBe(404);
    expect(keys.length).toBeGreaterThan(0);
  });

  it("is made from the business's own details on the first visit", async () => {
    const who = await me(maria);
    expect(who.user?.email).toBe(MARIA.email);
    expect(who.businesses[0]).toMatchObject({ id: amicableBusinessId(BAKERY), name: LISTING.name, role: "owner", onboarding: "done", categories: ["restaurant"] });
    expect(who.businesses).toHaveLength(MARIA.businesses.length);

    const { business, tools } = await read<{ business: Record<string, unknown>; tools: { id: string; enabled: boolean }[] }>(
      await door.owner(request(api(BAKERY, ""), maria)),
    );
    expect(business).toMatchObject({ address: "61 S Livingston Ave", city: "Livingston, NJ", phone: LISTING.phone, description: LISTING.about });
    expect(business.hours).toMatchObject({ mon: { open: "07:00", close: "18:00" }, sun: null });
    const on = tools.filter((t) => t.enabled).map((t) => t.id);
    expect(on).toEqual(expect.arrayContaining(["tasks", "kitchen_display", "menu", "insights"]));
    // What customers can reach stays off until the owner says so.
    for (const id of ["web_chat", "ai_receptionist", "online_ordering"]) expect(on).not.toContain(id);
  });

  it("keeps what is saved through a restart", async () => {
    await me(maria);
    expect((await addTask(maria, BAKERY, "Order flour")).status).toBeLessThan(300);
    door = open();
    expect(await tasks(maria, BAKERY)).toEqual(["Order flour"]);
  });

  it("never keeps the owner's email address", async () => {
    await me(maria);
    await addTask(maria, BAKERY, "Order flour");
    const saved = await readFile(path.join(dir, "analytics", BAKERY, "amicable", "state.json"), "utf8");
    expect(saved).toContain("Order flour");
    expect(saved).not.toContain(MARIA.email);
  });

  it("opens to nobody else", async () => {
    await me(maria);
    await me(sam);
    await addTask(maria, BAKERY, "Maria's private task");

    expect((await door.owner(request(api(BAKERY, "/tasks"), null))).status).toBe(401);
    expect((await door.owner(request(api(BAKERY, "/tasks"), sam))).status).toBe(404);
    expect((await addTask(sam, BAKERY, "Planted")).status).toBe(404);
    expect(lines.some((l) => l.includes("reason=other_business"))).toBe(true);
    expect(await tasks(maria, BAKERY)).toEqual(["Maria's private task"]);
    expect(await tasks(sam, SALON)).toEqual([]);

    // Maria's other shop answers the same way until it is the one on show.
    expect((await door.owner(request(api(MARIA.businesses[1], "/tasks"), maria))).status).toBe(404);
  });

  it("refuses changes sent from another site, or from nowhere", async () => {
    await me(maria);
    for (const origin of ["https://evil.example", null]) {
      const res = await door.owner(request(api(BAKERY, "/tasks"), maria, { body: { title: "Forged" }, origin }));
      expect(res.status).toBe(403);
    }
    expect(await tasks(maria, BAKERY)).toEqual([]);
  });

  it("has no accounts, passwords or team of its own", async () => {
    await me(maria);
    for (const url of ["/api/auth/register", "/api/auth/login", "/api/businesses"]) {
      expect((await door.owner(request(url, maria, { body: {} }))).status).toBe(404);
    }
    expect((await door.owner(request(api(BAKERY, "/team"), maria))).status).toBe(404);
  });

  it("starts empty for whoever claims the business next", async () => {
    await me(maria);
    await addTask(maria, BAKERY, "Left behind");
    await releaseClaim(store, BAKERY, undefined, new Date(), analytics, sessions);
    await store.update(BAKERY, (r) => ({
      ...r,
      siteStatus: "claimed",
      claimedBy: { channel: "email", masked: "s…@example.com", contactHash: hashOf(SAM.email), matchesRecord: false },
      claimVerifiedAt: new Date().toISOString(),
    }));
    const next = await signIn(SAM, BAKERY);
    await me(next);
    expect(await tasks(next, BAKERY)).toEqual([]);
    // The old owner's session ended with the release.
    expect((await door.owner(request(api(BAKERY, "/tasks"), maria))).status).not.toBe(200);
  });
});

describe("customers", () => {
  const slugOf = async (token: string) => (await me(token)).businesses[0].slug;
  const turnOn = (tool: string) => door.owner(request(api(BAKERY, `/tools/${tool}/enable`), maria, { method: "POST" }));
  const page = (slug: string, suffix = "") => door.visitor(request(`/api/public/${slug}${suffix}`, null));

  it("reach the business's page and menu once ordering is on", async () => {
    const slug = await slugOf(maria);
    await door.owner(request(api(BAKERY, "/menu/template"), maria, { method: "POST" }));
    await turnOn("online_ordering");
    const res = await page(slug);
    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json())).toContain("Hearth & Crumb Bakery");
    expect((await page(slug, "/menu")).status).toBe(200);
  });

  it("reach nothing for an unknown address", async () => {
    expect((await page("nobody-here-000000")).status).toBe(404);
  });

  it("reach nothing while a claim is waiting to be checked", async () => {
    const slug = await slugOf(maria);
    await store.update(BAKERY, (r) => ({ ...r, approvedAt: null }));
    door = open({ claimReview: true });
    expect((await page(slug)).status).toBe(404);
  });

  it("reach nothing after the claim is released", async () => {
    const slug = await slugOf(maria);
    await releaseClaim(store, BAKERY, undefined, new Date(), analytics, sessions);
    expect((await page(slug)).status).toBe(404);
  });
});

describe("opening hours from a listing", () => {
  it("reads the ways they are written", () => {
    expect(
      hoursFrom(["Monday: 9:00 AM – 5:00 PM", "Tuesday: 5 – 9 PM", "Wednesday: 11:00 AM – 2:00 PM, 5:00 PM – 9:00 PM", "Thursday: Open 24 hours", "Friday: Closed"]),
    ).toEqual({
      mon: { open: "09:00", close: "17:00" },
      tue: { open: "17:00", close: "21:00" },
      wed: { open: "11:00", close: "21:00" },
      thu: { open: "00:00", close: "23:59" },
      fri: null,
      sat: null,
      sun: null,
    });
  });

  it("makes nothing up when it can't", () => {
    expect(hoursFrom([])).toBeNull();
    expect(hoursFrom(["Call for hours"])).toBeNull();
  });
});

describe("Amicable's voice", () => {
  it("doesn't use up the allowance for asking the AI anything", async () => {
    await me(maria);
    const say = () => door.owner(request(api(BAKERY, "/tts"), maria, { body: { text: "On it." } }));
    // More sentences than an hour's model calls.
    for (let i = 0; i < 80; i++) expect((await say()).status).toBeLessThan(300);
    for (let i = 0; i < 80; i++) await say();
    const note = await door.owner(request(api(BAKERY, "/assistant/greeting"), maria, { body: {} }));
    expect(note.status).not.toBe(429);
  });
});

describe("the address", () => {
  const known = { name: "A", categoryId: null, about: null, phone: null, hours: [], services: [], website: null };

  it("keeps the street and the town apart, so neither is written twice", () => {
    expect(profileFields({ ...known, address: "61 S Livingston Ave, Livingston, NJ 07039", town: "Livingston" })).toMatchObject({ address: "61 S Livingston Ave", city: "Livingston, NJ" });
    expect(profileFields({ ...known, address: "12 Bloomfield Ave", town: "Montclair" })).toMatchObject({ address: "12 Bloomfield Ave", city: "Montclair" });
    expect(profileFields({ ...known, address: null, town: null })).toMatchObject({ address: null, city: null });
  });
});
