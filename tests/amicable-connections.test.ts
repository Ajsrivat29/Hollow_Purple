/**
 * Where the two halves meet: orders and paid invoices count as sales in
 * analytics, an approved Voice Inbox draft becomes a task, and Amicable can put
 * a spoken note in the Voice Inbox. No model is ever called.
 */
import { access, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createAccountSessions, ACCOUNT_COOKIE, type AccountSessions } from "@/lib/server/account/session";
import { callContext, type CallContext } from "@/lib/server/amicable/engine";
import { amicableBusinessId, amicableOwnerId } from "@/lib/server/amicable/ids";
import { amicableCacheDir, createAmicableService, type AmicableService } from "@/lib/server/amicable/service";
import { loadSource, loadSources, sourceStatuses } from "@/lib/server/analytics/adapters";
import { DEMO_OWNERS, seedDemo } from "@/lib/server/analytics/seed";
import { createAnalyticsStore, type AnalyticsStore } from "@/lib/server/analytics/store";
import { localTime } from "@/lib/server/analytics/time";
import { createLimiter } from "@/lib/server/sites/limits";
import { createOtpService, normalizeContact } from "@/lib/server/sites/otp";
import { createSiteStore, type SiteStore } from "@/lib/server/sites/store";
import type { VoiceItem } from "@/lib/voice/types";

const SECRET = "amicable-connections-secret-".repeat(3);
const ORIGIN = "http://localhost:3000";
const [MARIA] = DEMO_OWNERS;
const BAKERY = "demo-liv-bakery";

let dir: string;
let store: SiteStore;
let analytics: AnalyticsStore;
let sessions: AccountSessions;
let door: AmicableService;
let maria: string;
const submit = vi.fn();

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "essex-amicable-"));
  store = createSiteStore(dir);
  analytics = createAnalyticsStore(path.join(dir, "analytics"), () => undefined);
  sessions = createAccountSessions({ dir: path.join(dir, "account-sessions"), secret: SECRET });
  await seedDemo({ store, analytics, secret: SECRET, now: Date.now() });
  const contactHash = createOtpService({ secret: SECRET, sender: null }).contactHash(normalizeContact(MARIA.email));
  maria = await sessions.create({ contactHash, email: MARIA.email, active: BAKERY });
  submit.mockReset();
  door = createAmicableService({
    store,
    sessions,
    analytics,
    limiter: createLimiter(Date.now),
    dataDir: dir,
    voice: { submit },
    claimReview: false,
    mailer: null,
    appUrl: ORIGIN,
  });
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function request(url: string, body?: unknown) {
  const headers = new Headers({ host: "localhost:3000", cookie: `${ACCOUNT_COOKIE}=${maria}` });
  if (body !== undefined) {
    headers.set("origin", ORIGIN);
    headers.set("content-type", "application/json");
  }
  return new Request(`${ORIGIN}${url}`, { method: body === undefined ? "GET" : "POST", headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

const api = (suffix: string) => `/api/b/${amicableBusinessId(BAKERY)}${suffix}`;
const visit = async () => expect((await door.me(request("/api/amicable/me"))).status).toBe(200);
const tasks = async () => (await (await door.owner(request(api("/tasks?done=1")))).json()) as { title: string; status: string; priority: string; id: string }[];

async function sales() {
  const today = localTime(Date.now()).day;
  const tenant = analytics.tenant(BAKERY);
  return loadSource(tenant, await tenant.profile(), "pos", { from: today, to: today, now: Date.now() + 60_000 });
}

describe("sales", () => {
  const receipt = { kind: "receipt", customerName: "Pat", items: [{ description: "Tray", quantity: 2, unitCents: 1250 }], taxRatePct: 0 };

  it("counts a paid receipt, and not an unpaid invoice", async () => {
    await visit();
    const before = await analytics.tenant(BAKERY).recordedSales();
    expect((await door.owner(request(api("/invoices"), receipt))).status).toBe(201);
    expect((await door.owner(request(api("/invoices"), { ...receipt, kind: "invoice" }))).status).toBe(201);
    const after = await analytics.tenant(BAKERY).recordedSales();
    expect(after.slice(before.length)).toMatchObject([{ business_id: BAKERY, source: "pos", metric: "sale", value: 25, origin: "live" }]);
    // A demo business keeps its made-up history, with the real sale on top.
    const loaded = await sales();
    expect(loaded.origin).toBe("demo");
    expect(loaded.rows.filter((r) => r.origin === "live").map((r) => r.value)).toEqual([25]);
  });

  it("shows only real sales for a real business, and a register upload replaces them", async () => {
    await visit();
    const tenant = analytics.tenant(BAKERY);
    const profile = (await tenant.profile())!;
    await tenant.saveProfile({ ...profile, demo: null });
    const window = { from: localTime(Date.now()).day, to: localTime(Date.now()).day, now: Date.now() + 60_000 };
    expect((await loadSources(tenant, await tenant.profile(), window)).pos.origin).toBe("none");

    await door.owner(request(api("/invoices"), receipt));
    const live = await loadSources(tenant, await tenant.profile(), window);
    expect(live.pos).toMatchObject({ origin: "live", rows: [{ value: 25 }] });
    expect(sourceStatuses(live).find((s) => s.id === "pos")).toMatchObject({ detail: "Orders and paid invoices recorded here.", canUpload: true });

    await tenant.saveUpload("pos", [{ business_id: BAKERY, ts: Date.now(), source: "pos", metric: "sale", value: 99, origin: "upload" }], new Date().toISOString());
    expect((await sales()).rows.map((r) => r.value)).toEqual([99]);
  });
});

describe("orders and sales on Analytics", () => {
  const receipt = { kind: "receipt", customerName: "Pat", items: [{ description: "Tray", quantity: 2, unitCents: 1250 }], taxRatePct: 0 };
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const read = async (query: string) => door.owner(request(api(`/insights?${query}`)));

  it("follows the page's dates, so a range that ended yesterday leaves out today's sale", async () => {
    await visit();
    expect((await door.owner(request(api("/invoices"), receipt))).status).toBe(201);
    const today = (await (await read(`from=${day(-6)}&to=${day(0)}`)).json()) as { hasData: boolean; daily: { day: string }[] };
    expect(today.hasData).toBe(true);
    expect(today.daily).toHaveLength(7);
    const before = (await (await read(`from=${day(-6)}&to=${day(-1)}`)).json()) as { hasData: boolean };
    expect(before.hasData).toBe(false);
  });

  it("turns down dates that aren't a range", async () => {
    await visit();
    expect((await read(`from=${day(0)}&to=${day(-3)}`)).status).toBe(400);
    expect((await read("from=yesterday&to=today")).status).toBe(400);
    expect((await read(`from=${day(-500)}&to=${day(0)}`)).status).toBe(400);
    expect((await read("days=7")).status).toBe(200);
  });
});

describe("an approved draft", () => {
  const draft: VoiceItem = { id: "aaaaaaaaaaaaaaaa", kind: "todo", title: "Call about catering", text: "973-555-0142", priority: "high", heard: [], status: "approved", edited: false, by: "rules", score: null, note: null };

  it("becomes a task once, and goes again if the approval is taken back", async () => {
    await visit();
    await door.followNote(request("/api/voice/items", {}), draft);
    await door.followNote(request("/api/voice/items", {}), draft);
    expect((await tasks()).filter((t) => t.title === draft.title)).toMatchObject([{ status: "open", priority: "high" }]);
    await door.followNote(request("/api/voice/items", {}), { ...draft, status: "dismissed" });
    expect((await tasks()).some((t) => t.title === draft.title)).toBe(false);
  });

  it("keeps a task that has been done, and ignores replies and posts", async () => {
    await visit();
    await door.followNote(request("/api/voice/items", {}), draft);
    const [task] = (await tasks()).filter((t) => t.title === draft.title);
    const done = new Request(`${ORIGIN}${api(`/tasks/${task.id}`)}`, {
      method: "PUT",
      headers: { host: "localhost:3000", origin: ORIGIN, cookie: `${ACCOUNT_COOKIE}=${maria}`, "content-type": "application/json" },
      body: JSON.stringify({ status: "done" }),
    });
    expect((await door.owner(done)).status).toBe(200);
    await door.followNote(request("/api/voice/items", {}), { ...draft, status: "pending" });
    await door.followNote(request("/api/voice/items", {}), { ...draft, id: "bbbbbbbbbbbbbbbb", kind: "post", title: "A post" });
    const titles = (await tasks()).map((t) => t.title);
    expect(titles).toContain(draft.title);
    expect(titles).not.toContain("A post");
  });
});

describe("“take a note”", () => {
  const run = async (takeNote: NonNullable<CallContext["takeNote"]>) => {
    await visit();
    const engine = await door.engine();
    const { Assistant } = await import("@/amicable-embedded/server/ai/assistant");
    const assistant = new Assistant(engine.services);
    return callContext.run({ replyTo: null, maySend: async () => false, takeNote }, () =>
      assistant.runTool(amicableOwnerId(BAKERY), "Maria", amicableBusinessId(BAKERY), "take_note", { note: "we sold out of sourdough" }),
    );
  };

  it("hands the owner's words to the Voice Inbox and links there", async () => {
    const takeNote = vi.fn(async () => ({ ok: true as const, question: null, drafts: [{ kind: "todo", title: "Bake more" }] }));
    const { out, actions } = await run(takeNote);
    expect(takeNote).toHaveBeenCalledWith("we sold out of sourdough");
    expect(out).toMatchObject({ ok: true, saved: true, drafts: [{ title: "Bake more" }] });
    expect(actions).toEqual([expect.objectContaining({ kind: "note", link: "/app/ai-tools/voice" })]);
  });

  it("says why when the Voice Inbox turns it down, and saves nothing", async () => {
    const { out, actions } = await run(async () => ({ ok: false as const, error: "That was only background noise." }));
    expect(out).toMatchObject({ ok: false, error: "That was only background noise." });
    expect(actions).toEqual([]);
  });
});

describe("the working copy", () => {
  it("goes in the temp folder wherever saved data lives in the database", () => {
    expect(amicableCacheDir("/srv/data", {})).toBe("/srv/data");
    expect(amicableCacheDir("/srv/data", { VERCEL: "1" })).toBe(path.join(os.tmpdir(), "essex-amicable"));
    expect(amicableCacheDir("/srv/data", { DATA_STORE: "database", DATABASE_URL: "postgres://x" })).toBe(path.join(os.tmpdir(), "essex-amicable"));
    // A database address alone, without asking for it, still means the disk.
    expect(amicableCacheDir("/srv/data", { DATABASE_URL: "postgres://x" })).toBe("/srv/data");
  });

  it("is only a cache: a new instance with an empty one sees everything saved", async () => {
    const instance = (cacheDir: string) =>
      createAmicableService({ store, sessions, analytics, limiter: createLimiter(Date.now), dataDir: dir, cacheDir, voice: { submit }, claimReview: false, mailer: null, appUrl: ORIGIN });
    const one = path.join(dir, "instance-one");
    door = instance(one);
    await visit();
    const made = await door.owner(new Request(`${ORIGIN}${api("/tasks")}`, {
      method: "POST",
      headers: { host: "localhost:3000", cookie: `${ACCOUNT_COOKIE}=${maria}`, origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ title: "Survives a new instance" }),
    }));
    expect(made.status).toBe(201);
    await expect(access(path.join(one, "amicable", "cache.db"))).resolves.toBeUndefined();
    await expect(access(path.join(dir, "amicable", "cache.db"))).rejects.toThrow();
    await expect(access(path.join(dir, "analytics", BAKERY, "amicable", "state.json"))).resolves.toBeUndefined();

    door = instance(path.join(dir, "instance-two"));
    expect((await tasks()).map((t) => t.title)).toContain("Survives a new instance");
  });
});

describe("the owner's request reaches Amicable's tools", () => {
  type Asked = { messages: { content: unknown }[]; tools?: { name: string }[]; tool_choice?: { type: string; name?: string } };
  type Answer = { content: ({ type: "text"; text: string } | { type: "tool_use"; id: string; name: string | undefined; input: object })[]; stop_reason: string; usage: { input_tokens: number; output_tokens: number } };
  /** Stands in for the model: asked with take_note on offer, it calls it once, then says it's done. */
  const scripted = {
    async create(req: Asked): Promise<Answer> {
      const answered = JSON.stringify(req.messages).includes("tool_result");
      if (req.tool_choice?.type === "tool") return { content: [{ type: "tool_use", id: "forced", name: req.tool_choice.name, input: {} }], stop_reason: "tool_use", usage: { input_tokens: 1, output_tokens: 1 } };
      if (!answered && req.tools?.some((t) => t.name === "take_note")) {
        return { content: [{ type: "tool_use", id: "n1", name: "take_note", input: { note: "the back door lock is sticking" } }], stop_reason: "tool_use", usage: { input_tokens: 1, output_tokens: 1 } };
      }
      return { content: [{ type: "text", text: "Saved to your Voice Inbox." }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } };
    },
    async stream(req: Asked, onText: (t: string) => void): Promise<Answer> {
      const out = await scripted.create(req);
      for (const b of out.content) if (b.type === "text") onText(b.text);
      return out;
    },
  };

  it("even through the streamed chat, where the body is read outside the call", async () => {
    await visit();
    const engine = await door.engine();
    (engine.services.ai as unknown as { client: unknown }).client = scripted;
    submit.mockResolvedValue({ outcome: "ok", entry: { question: null, items: [{ kind: "todo", title: "Fix the back door lock" }] } });

    const res = await door.owner(new Request(`${ORIGIN}${api("/assistant/stream")}`, {
      method: "POST",
      headers: { host: "localhost:3000", cookie: `${ACCOUNT_COOKIE}=${maria}`, origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ text: "take a note, the back door lock is sticking", mode: "text" }),
    }));
    expect(res.status).toBe(200);
    const events = (await res.text()).trim().split("\n").map((line) => JSON.parse(line) as { type: string; actions?: { kind: string }[] });
    expect(submit).toHaveBeenCalledWith(maria, expect.anything(), { transcript: "the back door lock is sticking", source: "speech" });
    expect(events.at(-1)).toMatchObject({ type: "done", actions: [expect.objectContaining({ kind: "note" })] });
  });
});
