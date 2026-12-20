/**
 * Owner Analytics: who can see what. Three seeded owners, each with invented
 * businesses; nothing one of them sends can reach another's numbers.
 */
import { appendFile, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { Dashboard } from "@/lib/analytics/types";
import { createUsers } from "@/lib/server/account/users";
import { releaseClaim } from "@/lib/server/account/claims";
import { createAccountService, type AccountService } from "@/lib/server/account/service";
import { ACCOUNT_SESSION_TTL_SECONDS, createAccountSessions, type AccountSessions } from "@/lib/server/account/session";
import { createIngest } from "@/lib/server/analytics/ingest";
import { DEMO_OWNERS, removeDemo, seedDemo } from "@/lib/server/analytics/seed";
import { createAnalyticsService, type AnalyticsService } from "@/lib/server/analytics/service";
import { createAnalyticsStore, type AnalyticsStore } from "@/lib/server/analytics/store";
import { instantOf } from "@/lib/server/analytics/time";
import { demoDetails } from "@/lib/server/places/demo";
import { HttpError } from "@/lib/server/sites/http";
import { createLimiter, POLICIES } from "@/lib/server/sites/limits";
import { createOtpService, normalizeContact } from "@/lib/server/sites/otp";
import { createSiteStore, type SiteStore } from "@/lib/server/sites/store";

const SECRET = "analytics-test-secret-".repeat(3);
const BAKERY = "demo-liv-bakery";
const CAFE = "demo-mil-cafe";
const SALON = "demo-liv-salon";
const [MARIA, SAM] = DEMO_OWNERS;
/** Words that belong to someone other than Maria. */
const NOT_MARIAS = ["Willow", "Northfield", "New client blow-out", "Back to school trims", "Flu season", "demo-liv-salon", "demo-liv-apothecary", "demo-peer", "Peer"];

let dir: string;
let clock: number;
let store: SiteStore;
let analytics: AnalyticsStore;
let sessions: AccountSessions;
let account: AccountService;
let service: AnalyticsService;
let logs: string[];
let warnings: string[];
let mail: string[];

const hashOf = (email: string) => createOtpService({ secret: SECRET, sender: null }).contactHash(normalizeContact(email));
const signIn = (owner: { email: string; businesses?: readonly string[] }) =>
  sessions.create({ contactHash: hashOf(owner.email), email: owner.email, active: owner.businesses?.[0] });
const from = (ip = "7.7.7.7") => ({ ip });
const rejects = async (p: Promise<unknown>) => (await p.then(() => null, (e) => e)) as HttpError;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "essex-analytics-"));
  clock = instantOf("2026-12-03", 18);
  logs = [];
  warnings = [];
  mail = [];
  const now = () => clock;
  store = createSiteStore(dir);
  analytics = createAnalyticsStore(path.join(dir, "analytics"), (line) => warnings.push(line));
  sessions = createAccountSessions({ dir: path.join(dir, "account-sessions"), secret: SECRET, now });
  const limiter = createLimiter(now);
  account = createAccountService({
    store,
    limiter,
    otp: createOtpService({ secret: SECRET, sender: null, now, generate: () => "424242" }),
    sessions,
    users: createUsers({ dir: path.join(dir, "users"), secret: SECRET, now }),
    mailer: { provider: "console", send: async (m) => void mail.push(m.to) },
    analytics,
    now,
  });
  service = createAnalyticsService({
    store,
    analytics,
    sessions,
    account,
    limiter,
    secret: SECRET,
    ai: () => null,
    listing: async (id) => {
      const place = demoDetails(id);
      if (!place) throw new Error("not found");
      return { name: place.name, categoryId: null };
    },
    now,
    log: (line) => logs.push(line),
  });
  await seedDemo({ store, analytics, secret: SECRET, now: clock });
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const board = async (token: string, query: unknown = {}) => service.dashboard(token, from(), query);
const names = (d: Dashboard) => d.businesses.map((b) => b.name);

describe("each owner sees only their own business", () => {
  it("gives Maria her bakery and café, and Sam his salon", async () => {
    const maria = await board(await signIn(MARIA));
    const sam = await board(await signIn(SAM));
    expect(maria.business.name).toBe("Hearth & Crumb Bakery");
    expect(names(maria)).toEqual(["Hearth & Crumb Bakery", "Juniper Lane Café"]);
    expect(names(sam)).toEqual(["Willow & Shear Hair Studio"]);
    for (const word of NOT_MARIAS) expect(JSON.stringify(maria), word).not.toContain(word);
    for (const word of ["Hearth", "Juniper", "Free bun"]) expect(JSON.stringify(sam), word).not.toContain(word);
    expect(sam.today.visits!.value).not.toBe(maria.today.visits!.value);
    // Switching works by position, so a business id never needs to reach the browser.
    expect(JSON.stringify(maria)).not.toContain("demo-");
  });

  it("shows a local average only where five or more similar businesses allow it", async () => {
    const maria = await board(await signIn(MARIA));
    const sam = await board(await signIn(SAM));
    expect(maria.compare.benchmark.available).toBe(true);
    expect(sam.compare.benchmark.available).toBe(false);
    expect(sam.compare.rows.every((r) => r.local === null)).toBe(true);
  });
});

describe("a business can't be named, guessed or changed from outside", () => {
  it("refuses any request that tries", async () => {
    const token = await signIn(MARIA);
    const mine = await service.insights(token, from());
    const insightId = mine.insights[0].id;
    const promotionId = (await board(token)).promotions.rows[0].id;
    const attempts: Record<string, () => Promise<unknown>> = {
      "view ?businessId": () => service.dashboard(token, from(), { businessId: SALON }),
      "view ?business_id": () => service.dashboard(token, from(), { range: "7d", business_id: SALON }),
      "view ?id": () => service.dashboard(token, from(), { id: SALON }),
      "insights ?businessId": () => service.insights(token, from(), { businessId: SALON }),
      "export ?businessId": () => service.export(token, from(), { format: "csv", businessId: SALON }),
      "action body": () => service.act(token, from(), { insightId, businessId: SALON }),
      "undo body": () => service.undo(token, from(), { insightId, businessId: SALON }),
      "redemption body": () => service.logRedemption(token, from(), { promotionId, count: 1, businessId: SALON }),
      "import body": () => service.importData(token, from(), { source: "foot_traffic", csv: "date\n2026-12-01", businessId: SALON }),
      "remove body": () => service.removeImport(token, from(), { source: "foot_traffic", business_id: SALON }),
      "switch body": () => service.switchBusiness(token, from(), { position: 0, businessId: SALON }),
    };
    for (const [what, attempt] of Object.entries(attempts)) {
      // Naming a business is "not found"; any other unknown setting is simply refused.
      expect(await rejects(attempt()), what).toMatchObject(what === "view ?id" ? { status: 422 } : { status: 404, code: "NOT_FOUND" });
    }
    expect(logs.filter((l) => l.includes(`reason=other_business business=${SALON}`))).toHaveLength(Object.keys(attempts).length - 1);
    expect((await analytics.tenant(SALON).upload("foot_traffic"))).toBeNull();
  });

  it("switches only among the owner's own businesses, and only for that session", async () => {
    const maria = await signIn(MARIA);
    const other = await signIn(MARIA);
    const sam = await signIn(SAM);
    await service.switchBusiness(maria, from(), { position: 1 });
    expect((await board(maria)).business.name).toBe("Juniper Lane Café");
    expect((await board(other)).business.name).toBe("Hearth & Crumb Bakery");
    for (const position of [2, 99]) expect(await rejects(service.switchBusiness(maria, from(), { position }))).toMatchObject({ status: 422 });
    for (const position of [-1, 0.5, "1", SALON]) expect(await rejects(service.switchBusiness(maria, from(), { position }))).toMatchObject({ status: 422 });
    expect(await rejects(service.switchBusiness(sam, from(), { position: 1 }))).toMatchObject({ status: 422 });
    expect((await board(sam)).business.name).toBe("Willow & Shear Hair Studio");
  });

  it("can't act on another owner's recommendation or promotion", async () => {
    const maria = await signIn(MARIA);
    const sam = await signIn(SAM);
    const theirs = await service.insights(sam, from());
    await service.insights(maria, from());
    const theirPromo = (await board(sam)).promotions.rows[0].id;
    const before = (await store.get(SALON))!.promotions;

    expect(await rejects(service.act(maria, from(), { insightId: theirs.insights[0].id }))).toMatchObject({ status: 404 });
    expect(await rejects(service.undo(maria, from(), { insightId: theirs.insights[0].id }))).toMatchObject({ status: 404 });
    expect(await rejects(service.logRedemption(maria, from(), { promotionId: theirPromo, count: 5 }))).toMatchObject({ status: 404 });
    expect((await store.get(SALON))!.promotions).toEqual(before);
    expect((await analytics.tenant(SALON).events())).toEqual([]);
    expect((await service.insights(sam, from())).insights.every((i) => i.done === null)).toBe(true);
  });

  it("drops a row from another business even if it lands in the folder, and refuses to write one", async () => {
    const token = await signIn(MARIA);
    const row = { business_id: SALON, ts: clock - 1000, source: "web", metric: "page_view", value: 500, origin: "live", referrer: "FOREIGN-ROW" };
    await mkdir(path.join(dir, "analytics", BAKERY), { recursive: true });
    const before = (await board(token)).web!.views;
    await appendFile(path.join(dir, "analytics", BAKERY, "events.jsonl"), `${JSON.stringify(row)}\n`);
    const after = await board(token);
    expect(after.web!.views).toBe(before);
    expect(JSON.stringify(after)).not.toContain("FOREIGN-ROW");
    expect(warnings.join("\n")).toContain("foreign_rows_dropped");
    await expect(analytics.tenant(BAKERY).append([row as never])).rejects.toThrow();
    expect(() => analytics.tenant("../demo-liv-salon")).toThrow();
  });
});

describe("without signing in", () => {
  it("answers 401 to everything, without reading what was sent", async () => {
    const stale = await signIn(MARIA);
    clock += (ACCOUNT_SESSION_TTL_SECONDS + 60) * 1000;
    const signedOut = await signIn(MARIA);
    await sessions.destroy(signedOut);
    const noBusiness = await sessions.create({ contactHash: hashOf("nobody@nowhere.example"), email: "nobody@nowhere.example" });
    const input = vi.fn(() => ({}));

    let ip = 0;
    for (const token of [undefined, "", "x".repeat(43), "../../etc/passwd", stale, signedOut, noBusiness]) {
      const caller = from(`10.1.1.${++ip}`);
      for (const call of [
        () => service.dashboard(token, caller, input),
        () => service.insights(token, caller, input),
        () => service.export(token, caller, input),
        () => service.act(token, caller, input),
        () => service.undo(token, caller, input),
        () => service.importData(token, caller, input),
        () => service.removeImport(token, caller, input),
        () => service.logRedemption(token, caller, input),
        () => service.switchBusiness(token, caller, input),
      ]) {
        expect(await rejects(call())).toMatchObject({ status: 401 });
      }
    }
    expect(input).not.toHaveBeenCalled();
    expect(logs.every((l) => l.includes("event=denied"))).toBe(true);
  });
});

describe("exports", () => {
  it("contain only the signed-in owner's data", async () => {
    const maria = await signIn(MARIA);
    const sam = await signIn(SAM);
    await service.insights(maria, from());
    await service.insights(sam, from());
    for (const format of ["csv", "pdf"]) {
      const file = await service.export(maria, from(), { format, range: "30d" });
      const text = file.body.toString(format === "csv" ? "utf8" : "latin1");
      expect(file.filename).toBe(`essex-local-hearth-crumb-bakery-2026-11-04-to-2026-12-03.${format}`);
      expect(text).toContain("Free bun with any coffee");
      for (const word of [...NOT_MARIAS.filter((w) => w !== "Peer"), "Juniper"]) expect(text, `${format}: ${word}`).not.toContain(word);
    }
    const csv = (await service.export(sam, from(), { format: "csv", range: "7d" })).body.toString("utf8");
    expect(csv).toContain("Willow & Shear Hair Studio");
    expect(csv).not.toMatch(/Hearth|Free bun/);
    expect(csv).toContain("daily,2026-12-03,Visits,visits,");
  });

  it("are rate limited", async () => {
    const token = await signIn(SAM);
    for (let i = 0; i < POLICIES.analyticsExport.max; i++) await service.export(token, from(), { format: "csv", range: "today" });
    expect(await rejects(service.export(token, from(), { format: "csv" }))).toMatchObject({ status: 429, code: "RATE_LIMITED" });
    // Another owner is unaffected.
    await service.export(await signIn(MARIA), from("8.8.8.8"), { format: "csv", range: "today" });
  });
});

describe("the access log", () => {
  it("records who looked at which business, and never an email", async () => {
    const token = await signIn(MARIA);
    await board(token);
    expect(logs.at(-1)).toBe(`[analytics] event=view who=${hashOf(MARIA.email).slice(0, 12)} ip=7.7.7.7 business=${BAKERY}`);
    await service.dashboard(token, { ip: "1.1.1.1\nforged line" }, {});
    expect(logs.at(-1)).toContain("ip=invalid");
    expect(logs.join("\n")).not.toMatch(/example\.com|forged/);
  });
});

describe("the owner's own uploads", () => {
  it("replace the demo numbers for that business only, and can be removed", async () => {
    const maria = await signIn(MARIA);
    const sam = await signIn(SAM);
    const samBefore = await board(sam);
    const result = await service.importData(maria, from(), { source: "reviews", csv: 'date,rating,text\n2026-12-01,1,"<script>alert(1)</script> =cmd()"' });
    expect(result).toEqual({ imported: 1, skipped: 0 });
    const after = await board(maria);
    expect(after.reviews).toMatchObject({ origin: "upload", count: 1, average: 1 });
    expect(after.reviews!.recent[0].text).toBe("<script>alert(1)</script> =cmd()"); // kept as text; the page escapes it
    expect((await board(sam)).reviews).toEqual(samBefore.reviews);
    expect(await rejects(service.importData(maria, from(), { source: "reviews", csv: "date,rating\nnope,5" }))).toMatchObject({ status: 422, message: expect.stringContaining("Line 2") });
    await service.removeImport(maria, from(), { source: "reviews" });
    expect((await board(maria)).reviews!.origin).toBe("demo");
  });

  it("count a logged redemption for that promotion", async () => {
    const token = await signIn(MARIA);
    const before = (await board(token)).promotions.rows.find((p) => p.title === "Free bun with any coffee")!;
    await service.logRedemption(token, from(), { promotionId: before.id, count: 3, amount: 27 });
    const after = (await board(token)).promotions.rows.find((p) => p.id === before.id)!;
    expect(after.redemptions).toBe(before.redemptions + 3);
  });
});

describe("a business changing hands", () => {
  const upload = (token: string) => service.importData(token, from(), { source: "pos", csv: "date,amount\n2026-12-01,9999" });
  const takeOver = (email: string) =>
    store.update(BAKERY, (r) => ({
      ...r,
      siteStatus: "claimed",
      claimedBy: { channel: "email", masked: "x", contactHash: hashOf(email), matchesRecord: false },
      claimVerifiedAt: new Date(clock).toISOString(),
      approvedAt: new Date(clock).toISOString(),
    }));

  it("deletes the data when a claim is released", async () => {
    const maria = await signIn(MARIA);
    await upload(maria);
    await releaseClaim(store, BAKERY, undefined, new Date(clock), analytics);
    expect(await analytics.tenant(BAKERY).profile()).toBeNull();
    expect(await analytics.tenant(BAKERY).upload("pos")).toBeNull();
    expect(names(await board(maria))).toEqual(["Juniper Lane Café"]);
  });

  it("never shows a new claimant what the last one had, even if release was skipped", async () => {
    await upload(await signIn(MARIA));
    await service.insights(await signIn(MARIA), from());
    await takeOver("newcomer@other.example");
    const token = await signIn({ email: "newcomer@other.example" });
    const theirs = await board(token);
    expect(theirs.demo).toBe(false);
    expect([theirs.today.revenue, theirs.heatmap, theirs.reviews]).toEqual([null, null, null]);
    expect(JSON.stringify(theirs)).not.toContain("9999");
    expect(await analytics.tenant(BAKERY).upload("pos")).toBeNull();
    expect(await analytics.tenant(BAKERY).insights("2026-12-03")).toBeNull();
  });

  it("keeps the data when the same owner moves to a new email", async () => {
    const token = await signIn(MARIA);
    await upload(token);
    await account.requestEmailChange(from(), token, { email: "maria.new@example.com" });
    const moved = await account.confirmEmailChange(from(), token, { email: "maria.new@example.com", code: "424242" });
    const after = await board(moved.token);
    expect(after.sources.find((s) => s.id === "pos")!.origin).toBe("upload");
    expect(await rejects(service.dashboard(token, from(), {}))).toMatchObject({ status: 401 });
  });

  it("takes the demo owners away without touching a real claim", async () => {
    await takeOver("real@owner.example");
    await expect(seedDemo({ store, analytics, secret: SECRET, now: clock })).rejects.toThrow(/already claimed/);
    await removeDemo({ store, analytics, secret: SECRET, now: clock });
    expect((await store.get(BAKERY))!.claimedBy!.contactHash).toBe(hashOf("real@owner.example"));
    expect((await store.get(SALON))!.claimedBy).toBeNull();
    expect(await analytics.profiles()).toEqual([expect.objectContaining({ businessId: BAKERY })]);
  });
});

describe("counting real visits", () => {
  it("files each view and click under the business visited, without storing who it was", async () => {
    const ingest = createIngest({ analytics, secret: SECRET, claimReview: false, now: () => clock - 1000 });
    const visitor = { ip: "203.0.113.9", userAgent: "Mozilla/5.0 Safari", referer: "https://www.google.com/search?q=private", host: "local.test" };
    const record = (await store.get(CAFE))!;
    await ingest.view(record, "listing", visitor);
    await ingest.click(record, "call", "listing", visitor);
    const raw = await readFile(path.join(dir, "analytics", CAFE, "events.jsonl"), "utf8");
    expect(raw).not.toMatch(/203\.0\.113|Safari|private|google/);
    const rows = await analytics.tenant(CAFE).events();
    expect(rows.map((r) => r.metric).sort()).toEqual(["action_click", "page_view", "promo_view"]);
    expect(rows.every((r) => r.business_id === CAFE)).toBe(true);
    expect(await analytics.tenant(BAKERY).events()).toEqual([]);
  });
});
