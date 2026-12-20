/**
 * Reply Radar below the HTTP layer, with every provider, the mailer and Gmail
 * faked: nothing leaves without the owner's tap, an owner only ever reaches
 * their own business's messages, the website form and Gmail bring messages in
 * only when switched on, and no message, reply, address or token is logged.
 */
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { releaseClaim } from "@/lib/server/account/claims";
import { createAccountSessions, type AccountSessions } from "@/lib/server/account/session";
import { memoryAuditSink, provesLiveAi, recordCall, setAuditSink } from "@/lib/server/ai/audit";
import { createAiClient, type AiClient } from "@/lib/server/ai/providers";
import { DEMO_OWNERS, seedDemo } from "@/lib/server/analytics/seed";
import { createAnalyticsStore, type AnalyticsStore } from "@/lib/server/analytics/store";
import { instantOf } from "@/lib/server/analytics/time";
import { createMailer, type Mailer, type MailMessage } from "@/lib/server/mail/mailer";
import { addContactForm } from "@/lib/server/radar/form";
import { createGmailClient, GMAIL_SCOPE } from "@/lib/server/radar/gmail";
import { createRadarService, snoozeUntil, type RadarService } from "@/lib/server/radar/service";
import type { HttpError } from "@/lib/server/sites/http";
import { createLimiter, POLICIES, type Limiter } from "@/lib/server/sites/limits";
import { createOtpService, normalizeContact } from "@/lib/server/sites/otp";
import { publishedPageHeaders } from "@/lib/server/sites/page-headers";
import { createSiteStore, type SiteStore } from "@/lib/server/sites/store";
import type { RadarBoard } from "@/lib/radar/types";
import { ALL_KEYS, fakeProviders, testClientOptions, type FakeCall, type FakeReply } from "./helpers/fake-ai";
import { radarWellBehaved } from "./helpers/fake-radar";

const SECRET = "reply-radar-test-secret-".repeat(3);
const BAKERY = "demo-liv-bakery";
const CAFE = "demo-mil-cafe";
const SALON = "demo-liv-salon";
const SLUG = "hearth-and-crumb-ab12";
const [MARIA, SAM] = DEMO_OWNERS;
const caller = { ip: "7.7.7.7" };
const REDIRECT = "http://localhost:3000/api/radar/gmail/callback";

const LISTING = {
  name: "Hearth & Crumb Bakery",
  kind: "Bakery",
  town: "Livingston",
  address: "61 S Livingston Ave, Livingston, NJ 07039",
  phone: "(973) 555-0102",
  hours: ["Monday: 7:00 AM – 6:00 PM", "Sunday: Closed"],
  about: "Small-batch sourdough, laminated pastries and seasonal pies.",
};

const b64 = (text: string) => Buffer.from(text).toString("base64url");

/** A stand-in for Google's token, revoke and Gmail endpoints. */
function fakeGoogle() {
  const state = {
    scope: GMAIL_SCOPE,
    address: "maria.shop@gmail.com",
    refreshError: null as string | null,
    revoked: [] as string[],
    requests: [] as string[],
    inbox: [
      { id: "g1", threadId: "t1", from: '"Nina Park" <nina@example.com>', subject: "Cater our GMAILSUBJECT lunch?", body: "Could you cater our GMAILBODY lunch next week?\n\nOn Tue, Someone wrote:\n> older text" },
      { id: "g2", threadId: "t2", from: "noreply@billing.example.com", subject: "Receipt", body: "Your receipt." },
    ],
    replied: new Set<string>(),
    at: 0,
  };
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    state.requests.push(url.pathname);
    const form = new URLSearchParams(String(init?.body ?? ""));
    if (url.pathname === "/token") {
      if (form.get("grant_type") === "refresh_token") return state.refreshError ? reply({ error: state.refreshError }, 400) : reply({ access_token: "ACCESS-TOKEN-1" });
      return form.get("code") === "good-code" ? reply({ access_token: "ACCESS-TOKEN-1", refresh_token: "REFRESH-TOKEN-SECRET", scope: state.scope }) : reply({ error: "invalid_grant" }, 400);
    }
    if (url.pathname === "/revoke") {
      state.revoked.push(form.get("token")!);
      return reply({});
    }
    const at = url.pathname.replace("/gmail/v1/users/me", "");
    if (at === "/profile") return reply({ emailAddress: state.address });
    if (at === "/messages") return reply({ messages: state.inbox.map(({ id, threadId }) => ({ id, threadId })) });
    if (at.startsWith("/messages/")) {
      const m = state.inbox.find((x) => x.id === at.split("/")[2])!;
      return reply({ id: m.id, threadId: m.threadId, internalDate: String(state.at - 3_600_000), payload: { mimeType: "multipart/alternative", headers: [{ name: "From", value: m.from }, { name: "Subject", value: m.subject }], parts: [{ mimeType: "text/plain", body: { data: b64(m.body) } }] } });
    }
    if (at.startsWith("/threads/")) {
      const thread = at.split("/")[2];
      return reply({ messages: state.replied.has(thread) ? [{ internalDate: String(state.at), labelIds: ["SENT"] }] : [{ internalDate: String(state.at - 3_600_000), labelIds: ["INBOX"] }] });
    }
    return reply({}, 404);
  }) as typeof fetch;
  return { state, client: createGmailClient({ clientId: "test-client", clientSecret: "test-secret", appUrl: undefined, oidcBaseUrl: undefined }, { baseUrl: "http://gmail.test", fetchImpl }) };
}

let dir: string;
let clock: number;
let store: SiteStore;
let analytics: AnalyticsStore;
let sessions: AccountSessions;
let limiter: Limiter;
let radar: RadarService;
let maria: string;
let sam: string;
let calls: FakeCall[];
let client: AiClient | null;
let handler: (call: FakeCall) => FakeReply | Promise<FakeReply>;
let lines: string[];
let mail: MailMessage[];
let mailer: Mailer | null;
let claimReview: boolean;
let google: ReturnType<typeof fakeGoogle>;

const hashOf = (email: string) => createOtpService({ secret: SECRET, sender: null }).contactHash(normalizeContact(email));
const signIn = (owner: { email: string; businesses: readonly string[] }, business: string = owner.businesses[0]) =>
  sessions.create({ contactHash: hashOf(owner.email), email: owner.email, active: business });

function build() {
  radar = createRadarService({ store, analytics, sessions, limiter, ai: () => client, listing: async () => LISTING, mailer, gmail: google.client, secret: SECRET, claimReview, now: () => clock, log: (l) => lines.push(l) });
}

let fetchImpl: typeof fetch;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "essex-radar-"));
  clock = instantOf("2026-12-03", 17);
  const now = () => clock;
  handler = radarWellBehaved;
  const fake = fakeProviders((call) => handler(call));
  calls = fake.calls;
  fetchImpl = fake.fetchImpl;
  client = createAiClient(testClientOptions(fake.fetchImpl, { keys: ALL_KEYS }).options);
  lines = [];
  mail = [];
  mailer = { provider: "smtp", send: async (m) => void mail.push(m) };
  claimReview = false;
  google = fakeGoogle();
  google.state.at = clock;
  store = createSiteStore(dir);
  analytics = createAnalyticsStore(path.join(dir, "analytics"), (l) => lines.push(l));
  sessions = createAccountSessions({ dir: path.join(dir, "account-sessions"), secret: SECRET, now });
  limiter = createLimiter(now);
  await seedDemo({ store, analytics, secret: SECRET, now: clock });
  maria = await signIn(MARIA);
  sam = await signIn(SAM);
  build();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

const status = async (work: Promise<unknown>) => {
  try {
    await work;
    return 200;
  } catch (err) {
    return (err as HttpError).status;
  }
};
const paste = (message: string, extra: { name?: string; replyTo?: string } = {}, token = maria) => radar.paste(token, caller, { message, ...extra });
const check = (token = maria) => radar.check(token, caller, {});
const first = (board: RadarBoard) => board.open[0];
const filesFor = (businessId: string) => readdir(path.join(dir, "analytics", businessId, "radar", "messages")).catch(() => [] as string[]);

async function publish(businessId = BAKERY, slug = SLUG) {
  await store.update(businessId, (r) => ({ ...r, siteStatus: "published", siteSlug: slug, publishedAt: new Date(clock).toISOString() }));
}
async function formOn() {
  await publish();
  await radar.settings(maria, caller, { contactForm: true });
}
const FORM = { name: "Omar", email: "omar@example.com", phone: "", message: "Do you cater small office parties?", website: "" };

async function connectGmail(aiAllowed = false) {
  const { url, flow } = await radar.gmailStart(maria, caller, { aiAllowed }, REDIRECT);
  const state = new URL(url).searchParams.get("state");
  const outcome = await radar.gmailFinish(maria, caller, { code: "good-code", state, error: null, cookie: flow }, REDIRECT);
  return { url, flow, state, outcome };
}

describe("the demo: three messages", () => {
  it("are ranked, drafted and answered, and nothing is emailed", async () => {
    await radar.demo(maria, caller, {});
    const board = await check();
    expect(board.open.map((m) => [m.from.name, m.triage.kind])).toEqual([["Marcus Bell", "complaint"], ["Dana Whitfield", "lead"], ["Growth Team", "spam"]]);
    const [complaint, lead, spam] = board.open;
    expect(lead.triage.money).toMatchObject({ amount: 450, basis: "they_mentioned" });
    expect(lead.flags).toEqual(["price", "time"]);
    expect(complaint.flags).toContain("refund");
    expect(spam.draft).toBeNull();
    expect(spam.flags).toEqual(["ai_text"]);
    expect(board.counter).toMatchObject({ answered: 2, waiting: 2, waitingValue: 450, averageReplyMs: 17.5 * 3_600_000 });

    for (const message of [complaint, lead]) {
      const sent = await radar.send(maria, caller, { id: message.id, version: message.version, confirmed: true });
      expect(sent.outcome).toBe("sent");
    }
    const after = await radar.act(maria, caller, { id: spam.id, action: "dismiss" });
    expect(after.open).toEqual([]);
    expect(after.counter).toMatchObject({ answered: 4, waiting: 0 });
    expect(after.done.find((m) => m.id === lead.id)?.sentVia).toBe("demo");
    expect(mail).toEqual([]);
  });

  it("start over when loaded again, and are only for demo businesses", async () => {
    await radar.demo(maria, caller, {});
    await radar.demo(maria, caller, {});
    expect(await filesFor(BAKERY)).toHaveLength(5);
    // A real listing, claimed the same way, is never offered invented messages.
    const bakery = (await store.get(BAKERY))!;
    const real = "osm-node-77";
    await store.update(real, (r) => ({ ...r, siteStatus: "claimed", claimedBy: bakery.claimedBy, claimVerifiedAt: bakery.claimVerifiedAt, approvedAt: bakery.approvedAt }));
    const atReal = await signIn(MARIA, real);
    expect((await radar.board(atReal, caller)).demo).toBe(false);
    expect(await status(radar.demo(atReal, caller, {}))).toBe(404);
  });
});

describe("the audit log", () => {
  it("has a radar run with a Gemini plan, a writer per reply and the reviewer's scores", async () => {
    const sink = memoryAuditSink();
    setAuditSink(sink);
    try {
      client = createAiClient(testClientOptions(fetchImpl, { keys: ALL_KEYS, log: recordCall }).options);
      await radar.demo(maria, caller, {});
      await check();
      const run = sink.runs.find((r) => r.feature === "radar")!;
      expect(run).toMatchObject({ businessId: BAKERY, outcome: "ai" });
      expect(provesLiveAi(run)).toMatchObject({ plan: 1, work: 2, ok: true });
      expect(run.scores.every((x) => x.score >= 4)).toBe(true);
      expect(JSON.stringify(run)).not.toMatch(/Marcus|Dana|catering/i);
    } finally {
      setAuditSink(null);
    }
  });
});

describe("nothing is sent without the owner's tap", () => {
  it("not by arriving, being checked, edited, snoozed or the morning run", async () => {
    await formOn();
    await radar.submitForm(SLUG, FORM, caller);
    let board = await paste("Could you cater our party?", { name: "Lee", replyTo: "lee@example.com" });
    board = await check();
    const m = first(board);
    board = await radar.act(maria, caller, { id: m.id, action: "edit", text: "Hi Lee, I'll look into it." });
    await radar.act(maria, caller, { id: m.id, action: "snooze", until: "later" });
    clock = instantOf("2026-12-04", 7);
    await radar.morning();
    expect(mail).toEqual([]);
  });

  it("emails exactly the words on screen, to the address given, with replies going to the owner", async () => {
    await paste("Do you do gift cards?", { name: "Lee", replyTo: "lee@example.com" });
    const m = first(await check());
    expect(m.way).toBe("email");
    const result = await radar.send(maria, caller, { id: m.id, version: m.version, confirmed: false });
    expect(result.outcome).toBe("sent");
    expect(mail).toHaveLength(1);
    expect(mail[0]).toMatchObject({ to: "lee@example.com", replyTo: MARIA.email, subject: "A reply from Hearth & Crumb Bakery", private: true });
    expect(mail[0].text.startsWith(m.draft!.text)).toBe(true);
    expect(mail[0].text).not.toContain("Do you do gift cards?");
  });

  it("needs a second tap for a flagged reply, and refuses words the owner hasn't seen", async () => {
    await paste("How much to cater our party?", { name: "Lee", replyTo: "lee@example.com" });
    const m = first(await check());
    expect(m.flags).toContain("price");
    expect(await status(radar.send(maria, caller, { id: m.id, version: m.version }))).toBe(409);
    await radar.act(maria, caller, { id: m.id, action: "edit", text: "New words." });
    expect(await status(radar.send(maria, caller, { id: m.id, version: m.version, confirmed: true }))).toBe(409);
    expect(mail).toEqual([]);
    expect((await radar.send(maria, caller, { id: m.id, version: m.version + 1, confirmed: true })).outcome).toBe("sent");
    expect(mail).toHaveLength(1);
    expect(mail[0].text.startsWith("New words.")).toBe(true);
  });

  it("sends once, however many taps arrive together", async () => {
    await paste("Do you do gift cards?", { replyTo: "lee@example.com" });
    const m = first(await check());
    const tries = await Promise.all([1, 2, 3].map(() => status(radar.send(maria, caller, { id: m.id, version: m.version }))));
    expect(tries.sort()).toEqual([200, 409, 409]);
    expect(mail).toHaveLength(1);
  });

  it("keeps a reply that failed to send", async () => {
    mailer = { provider: "smtp", send: async () => Promise.reject(new Error("smtp down")) };
    build();
    await paste("Do you do gift cards?", { replyTo: "lee@example.com" });
    const m = first(await check());
    expect(await status(radar.send(maria, caller, { id: m.id, version: m.version }))).toBe(502);
    expect(first(await radar.board(maria, caller))).toMatchObject({ id: m.id, status: "open" });
  });

  it.each([
    ["there is only the development mailer", () => (mailer = { provider: "console", send: async (m) => void mail.push(m) })],
    ["there is no mailer", () => (mailer = null)],
    ["the claim is still waiting for review", () => (claimReview = true)],
  ])("hands the reply to the owner's own app when %s", async (_, arrange) => {
    arrange();
    build();
    await store.update(BAKERY, (r) => ({ ...r, approvedAt: claimReview ? null : r.approvedAt }));
    await paste("Do you do gift cards?", { replyTo: "lee@example.com" });
    const m = first(await check());
    const result = await radar.send(maria, caller, { id: m.id, version: m.version });
    expect(result).toMatchObject({ outcome: "handoff", way: "own_email" });
    expect(result.outcome === "handoff" && result.href?.startsWith("mailto:lee@example.com?subject=")).toBe(true);
    expect(mail).toEqual([]);
    // Only the owner saying so marks it answered.
    expect(first(await radar.board(maria, caller)).status).toBe("open");
    const board = await radar.act(maria, caller, { id: m.id, action: "sent_myself", version: m.version });
    expect(board.done[0]).toMatchObject({ status: "sent", sentVia: "own_app" });
  });

  it("limits how much mail an owner can send", async () => {
    for (let i = 0; i <= POLICIES.radarSend.max; i++) await paste(`Question number ${i}?`, { replyTo: "lee@example.com" });
    const rows = await analytics.tenant(BAKERY).radar.list();
    const outcomes: number[] = [];
    client = null;
    for (const row of rows) {
      await radar.act(maria, caller, { id: row.id, action: "edit", text: "Thanks." });
      outcomes.push(await status(radar.send(maria, caller, { id: row.id, version: row.version + 1 })));
    }
    expect(outcomes.filter((s) => s === 200)).toHaveLength(POLICIES.radarSend.max);
    expect(outcomes.at(-1)).toBe(429);
  });
});

describe("only your own business", () => {
  let id: string;
  beforeEach(async () => {
    await paste("Do you cater? CANARY-BAKERY", { name: "Lee", replyTo: "lee@example.com" });
    id = first(await check()).id;
  });

  it("shows another owner none of it", async () => {
    const theirs = await radar.board(sam, caller);
    expect(JSON.stringify(theirs)).not.toContain("CANARY-BAKERY");
    expect(theirs.open).toEqual([]);
  });

  it("answers another owner 'not found' for every action on it, and logs the try", async () => {
    const tries = [
      radar.act(sam, caller, { id, action: "edit", text: "mine now" }),
      radar.act(sam, caller, { id, action: "dismiss" }),
      radar.act(sam, caller, { id, action: "snooze", until: "later" }),
      radar.act(sam, caller, { id, action: "sent_myself", version: 2 }),
      radar.send(sam, caller, { id, version: 2, confirmed: true }),
      radar.remove(sam, caller, { id }),
    ];
    expect(await Promise.all(tries.map(status))).toEqual(tries.map(() => 404));
    expect(mail).toEqual([]);
    expect(await filesFor(BAKERY)).toHaveLength(1);
    expect(lines.join("\n")).toMatch(/\[radar\] event=denied .*reason=unknown_message/);
  });

  it("refuses a request that names the business, on every route", async () => {
    const named = { businessId: BAKERY };
    const tries = [
      radar.board(sam, caller, named),
      radar.check(sam, caller, named),
      radar.paste(sam, caller, { ...named, message: "hello there" }),
      radar.act(sam, caller, { ...named, id, action: "dismiss" }),
      radar.send(sam, caller, { ...named, id, version: 2 }),
      radar.remove(sam, caller, { ...named, id }),
      radar.wipe(sam, caller, { ...named, confirm: "delete" }),
      radar.style(sam, caller, { ...named, sample: "x".repeat(60), approve: true }),
      radar.removeStyle(sam, caller, named),
      radar.settings(sam, caller, { ...named, contactForm: false }),
      radar.demo(sam, caller, named),
      radar.gmailStart(sam, caller, { ...named, aiAllowed: false }, REDIRECT),
      radar.gmailDisconnect(sam, caller, named),
    ];
    expect(await Promise.all(tries.map(status))).toEqual(tries.map(() => 404));
    expect(await filesFor(BAKERY)).toHaveLength(1);
    expect(lines.join("\n")).toMatch(/reason=other_business business=demo-liv-bakery/);
  });

  it("gives a stranger nothing, and someone with no business 'not found'", async () => {
    const user = await sessions.create({ contactHash: hashOf("just.a.user@example.com"), email: "just.a.user@example.com", owner: false });
    for (const [token, expected] of [[null, 401], ["x".repeat(43), 401], [user, 404]] as const) {
      expect(await status(radar.board(token, caller))).toBe(expected);
      expect(await status(radar.check(token, caller, {}))).toBe(expected);
      expect(await status(radar.send(token, caller, { id, version: 2 }))).toBe(expected);
      expect(await status(radar.wipe(token, caller, { confirm: "delete" }))).toBe(expected);
    }
  });

  it("keeps one owner's two businesses apart", async () => {
    const atCafe = await signIn(MARIA, CAFE);
    expect((await radar.board(atCafe, caller)).open).toEqual([]);
    expect(await status(radar.send(atCafe, caller, { id, version: 2, confirmed: true }))).toBe(404);
  });

  it("drops a row planted in the wrong business's folder", async () => {
    const mine = await readFile(path.join(dir, "analytics", BAKERY, "radar", "messages", `${id}.json`), "utf8");
    const theirs = path.join(dir, "analytics", SALON, "radar", "messages");
    await radar.board(sam, caller);
    await mkdir(theirs, { recursive: true });
    await writeFile(path.join(theirs, `${id}.json`), mine);
    expect((await radar.board(sam, caller)).open).toEqual([]);
    expect(await status(radar.send(sam, caller, { id, version: 2, confirmed: true }))).toBe(404);
  });

  it("deletes everything when the claim is released, so a new claimant finds nothing", async () => {
    await releaseClaim(store, BAKERY, undefined, new Date(clock), analytics);
    expect(await filesFor(BAKERY)).toEqual([]);
  });

  it("saves nothing if the owner signs out while the check is still running", async () => {
    await paste("Another question?", {});
    handler = async (call) => {
      await sessions.destroy(maria);
      return radarWellBehaved(call);
    };
    expect(await status(check())).toBe(401);
    expect((await analytics.tenant(BAKERY).radar.list()).filter((r) => !r.checked)).toHaveLength(1);
  });
});

describe("the form on the owner's website", () => {
  it("is off until a published, approved owner switches it on", async () => {
    expect(await status(radar.settings(maria, caller, { contactForm: true }))).toBe(409);
    await publish();
    expect(await radar.formAt(SLUG)).toBeNull();
    expect((await radar.submitForm(SLUG, FORM, caller)).status).toBe(404);
    await radar.settings(maria, caller, { contactForm: true });
    expect(await radar.formAt(SLUG)).not.toBeNull();
    expect((await radar.submitForm(SLUG, FORM, caller)).ok).toBe(true);
    const board = await radar.board(maria, caller);
    expect(first(board)).toMatchObject({ source: "form", checked: false, draft: null, from: { name: "Omar", email: "omar@example.com", phone: null } });
    await radar.settings(maria, caller, { contactForm: false });
    expect((await radar.submitForm(SLUG, FORM, caller)).status).toBe(404);
  });

  it("stops while a claim awaits review, and never carries over to a new owner", async () => {
    await formOn();
    claimReview = true;
    build();
    await store.update(BAKERY, (r) => ({ ...r, approvedAt: null }));
    expect(await radar.formAt(SLUG)).toBeNull();
    claimReview = false;
    build();
    await store.update(BAKERY, (r) => ({ ...r, claimedBy: { ...r.claimedBy!, contactHash: hashOf("new.owner@example.com") } }));
    expect(await radar.formAt(SLUG)).toBeNull();
    expect((await radar.submitForm(SLUG, FORM, caller)).status).toBe(404);
  });

  it("checks what visitors send, and quietly drops what fills the hidden box", async () => {
    await formOn();
    for (const [fields, wanted] of [
      [{ ...FORM, name: " " }, /name/],
      [{ ...FORM, email: "nope" }, /email address doesn’t look right/],
      [{ ...FORM, email: "" }, /email address or a phone number/],
      [{ ...FORM, message: "" }, /write your message/],
      [{ ...FORM, message: "x".repeat(2001) }, /under 2000/],
    ] as const) {
      expect((await radar.submitForm(SLUG, fields, { ip: `1.1.1.${wanted.source.length}` })).message).toMatch(wanted);
    }
    expect((await radar.submitForm(SLUG, { ...FORM, website: "http://spam.example" }, caller)).ok).toBe(true);
    expect(await filesFor(BAKERY)).toEqual([]);
  });

  it("is rate limited per visitor and per business", async () => {
    await formOn();
    const from = (ip: string) => radar.submitForm(SLUG, FORM, { ip });
    for (let i = 0; i < POLICIES.radarFormIp.max; i++) expect((await from("9.9.9.9")).ok).toBe(true);
    expect((await from("9.9.9.9")).status).toBe(429);
    for (let i = POLICIES.radarFormIp.max; i < POLICIES.radarFormBusiness.max; i++) expect((await from(`8.8.${i}.1`)).ok).toBe(true);
    expect((await from("8.8.200.1")).status).toBe(429);
  });

  it("is added only where asked, and only then may the page submit anything", () => {
    const page = '<html><head></head><body><main></main><footer class="site-footer"></footer></body></html>';
    const withForm = addContactForm(page, SLUG);
    expect(withForm).toContain(`action="/b/${SLUG}/contact"`);
    expect(withForm.indexOf('id="message"')).toBeLessThan(withForm.indexOf("<footer"));
    expect(publishedPageHeaders(true)["Content-Security-Policy"]).toContain("form-action 'none'");
    expect(publishedPageHeaders(true, { form: true })["Content-Security-Policy"]).toContain("form-action 'self'");
    expect(publishedPageHeaders(true, { form: true })["Content-Security-Policy"]).toContain("default-src 'none'");
  });
});

describe("Gmail, read-only", () => {
  it("asks only to read, and only the same owner and business can finish", async () => {
    const { url, flow, state } = await connectGmail();
    const asked = new URL(url).searchParams;
    expect(asked.get("scope")).toBe(GMAIL_SCOPE);
    expect(asked.get("access_type")).toBe("offline");
    expect(asked.get("code_challenge_method")).toBe("S256");
    expect((await radar.board(maria, caller)).gmail.connected).toMatchObject({ address: "maria.shop@gmail.com", aiAllowed: false });
    const answer = { code: "good-code", state, error: null, cookie: flow };
    expect(await radar.gmailFinish(sam, caller, answer, REDIRECT)).toBe("failed");
    expect(await radar.gmailFinish(await signIn(MARIA, CAFE), caller, answer, REDIRECT)).toBe("failed");
    expect(await radar.gmailFinish(maria, caller, { ...answer, state: "forged" }, REDIRECT)).toBe("failed");
    expect((await radar.board(sam, caller)).gmail.connected).toBeNull();
  });

  it("connects nothing if reading wasn't granted, and gives back what was", async () => {
    google.state.scope = "openid";
    expect((await connectGmail()).outcome).toBe("no_access");
    expect(google.state.revoked).toEqual(["REFRESH-TOKEN-SECRET"]);
    expect((await radar.board(maria, caller)).gmail.connected).toBeNull();
  });

  it("stores the token encrypted", async () => {
    await connectGmail();
    const kept = await readFile(path.join(dir, "analytics", BAKERY, "radar", "settings.json"), "utf8");
    expect(kept).not.toContain("REFRESH-TOKEN-SECRET");
  });

  it("brings mail in at a check, keeping it from AI unless the owner allowed that", async () => {
    await connectGmail(false);
    const board = await check();
    expect(board.open).toHaveLength(1);
    expect(first(board)).toMatchObject({ source: "gmail", way: "gmail", checked: true, from: { name: "Nina Park", email: "nina@example.com" } });
    expect(first(board).body).not.toContain("older text");
    expect(first(board).draft?.by).toBe("rules");
    expect(calls).toEqual([]);
    expect(JSON.stringify(board)).not.toContain("threadId");
    // The same mail isn't brought in twice, even after the owner deletes it.
    await radar.remove(maria, caller, { id: first(board).id });
    expect((await check()).open).toEqual([]);
  });

  it("uses AI on mail only with that consent", async () => {
    await connectGmail(true);
    const board = await check();
    expect(first(board).draft?.by).toBe("ai");
    expect(calls.length).toBeGreaterThan(0);
  });

  it("never sends from Gmail: it opens the conversation for the owner", async () => {
    await connectGmail();
    const m = first(await check());
    const result = await radar.send(maria, caller, { id: m.id, version: m.version, confirmed: true });
    expect(result).toMatchObject({ outcome: "handoff", way: "gmail" });
    expect(mail).toEqual([]);
    expect(google.state.requests.filter((p) => p.includes("send"))).toEqual([]);
  });

  it("notices a reply the owner sent from Gmail", async () => {
    await connectGmail();
    await check();
    google.state.replied.add("t1");
    const board = await check();
    expect(board.done[0]).toMatchObject({ status: "sent", sentVia: "gmail" });
  });

  it("disconnects: revoked at Google, token and Gmail messages deleted, others kept", async () => {
    await paste("A pasted question?");
    await connectGmail();
    await check();
    const board = await radar.gmailDisconnect(maria, caller, {});
    expect(google.state.revoked).toEqual(["REFRESH-TOKEN-SECRET"]);
    expect(board.gmail.connected).toBeNull();
    expect(board.open.map((m) => m.source)).toEqual(["pasted"]);
    const kept = await readFile(path.join(dir, "analytics", BAKERY, "radar", "settings.json"), "utf8");
    expect(JSON.parse(kept).gmail).toBeNull();
  });

  it("deletes everything on request", async () => {
    await formOn();
    await paste("A pasted question?");
    await radar.style(maria, caller, { sample: "Hey there!\nThanks for coming by, we love having you.\nMaria", approve: true });
    await connectGmail();
    await check();
    const board = await radar.wipe(maria, caller, { confirm: "delete" });
    expect(board).toMatchObject({ open: [], done: [], style: null, lastCheck: null, gmail: { connected: null }, form: { enabled: false } });
    expect(await filesFor(BAKERY)).toEqual([]);
    expect(google.state.revoked).toEqual(["REFRESH-TOKEN-SECRET"]);
  });

  it("drops a connection made by someone who no longer owns the business", async () => {
    await connectGmail();
    await check();
    const next = "maria.new@example.com";
    await analytics.reassign(BAKERY, hashOf(MARIA.email), hashOf(next));
    await store.update(BAKERY, (r) => ({ ...r, claimedBy: { ...r.claimedBy!, contactHash: hashOf(next) } }));
    const board = await radar.board(await signIn({ email: next, businesses: [BAKERY] }), caller);
    expect(board.gmail.connected).toBeNull();
    expect(board.open).toEqual([]);
    expect(google.state.revoked).toEqual(["REFRESH-TOKEN-SECRET"]);
  });

  it("forgets a permission Google has withdrawn", async () => {
    await connectGmail();
    google.state.refreshError = "invalid_grant";
    const board = await check();
    expect(board.gmail.connected).toBeNull();
    expect(board.lastCheck?.notes.join(" ")).toMatch(/no longer allows/);
  });
});

describe("the morning run", () => {
  it("sorts new messages once each morning, only in the morning", async () => {
    await paste("Do you cater?");
    clock = instantOf("2026-12-04", 5);
    expect(await radar.morning()).toBe(0);
    clock = instantOf("2026-12-04", 13);
    expect(await radar.morning()).toBe(0);
    clock = instantOf("2026-12-04", 7);
    expect(await radar.morning()).toBe(1);
    expect(first(await radar.board(await signIn(MARIA), caller)).checked).toBe(true);
    await paste("Another one?", {}, await signIn(MARIA));
    expect(await radar.morning()).toBe(0);
    clock = instantOf("2026-12-05", 7);
    expect(await radar.morning()).toBe(1);
    expect(mail).toEqual([]);
  });
});

describe("the owner's voice and the counter", () => {
  it("is kept only once approved, then waiting drafts are written again in it", async () => {
    await paste("Do you do gift cards?", { name: "Lee" });
    await check();
    const sample = "Hey there!\nThanks so much for stopping by, we love having you.\nCheers,\nMaria";
    const preview = await radar.style(maria, caller, { sample, approve: false });
    expect(preview).toMatchObject({ preview: { style: { greeting: "Hey" } } });
    expect((await radar.board(maria, caller)).style).toBeNull();
    await radar.style(maria, caller, { sample, approve: true });
    const board = await radar.board(maria, caller);
    expect(board.style?.signoff).toBe("Cheers,\nMaria");
    expect(board.unchecked).toBe(1);
    calls.length = 0;
    await check();
    expect(calls.find((c) => c.role === "radar-worker")!.prompt).toContain("<style>");
  });

  it("averages the time from arrival to reply", async () => {
    await paste("Question one?", { replyTo: "a@example.com" });
    const m = first(await check());
    clock += 2 * 3_600_000;
    const sent = await radar.send(await signIn(MARIA), caller, { id: m.id, version: m.version });
    expect(sent.outcome === "sent" && sent.board.counter).toMatchObject({ averageReplyMs: 2 * 3_600_000, answered: 1, waiting: 0 });
  });

  it("snoozes to a New Jersey morning", () => {
    const thursday = instantOf("2026-12-03", 17);
    expect(snoozeUntil("tomorrow", thursday)).toBe(instantOf("2026-12-04", 8));
    expect(snoozeUntil("next_week", thursday)).toBe(instantOf("2026-12-07", 8));
    expect(snoozeUntil("later", thursday)).toBe(thursday + 3 * 3_600_000);
  });
});

describe("logs", () => {
  it("carry no message, reply, name, address, sample or token", async () => {
    const consoleLines: string[] = [];
    for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((...args) => void consoleLines.push(args.join(" ")));
    mailer = createMailer({ provider: "console" });
    // The development mailer, asked to send somebody's correspondence.
    await mailer.send({ to: "CANARY-TO@example.com", subject: "CANARY-SUBJECT", text: "CANARY-TEXT", html: "CANARY-HTML", private: true });
    mailer = { provider: "smtp", send: async () => Promise.reject(new Error("550 CANARY-SMTP lee.canary@example.com")) };
    build();
    await formOn();
    await radar.submitForm(SLUG, { ...FORM, name: "Canaryname", email: "form.canary@example.com", message: "CANARYBODY do you cater?" }, caller);
    await paste("CANARYPASTE do you cater?", { name: "Canaryname", replyTo: "lee.canary@example.com" });
    await radar.style(maria, caller, { sample: "Hey there!\nCANARYSTYLE thanks for coming by today.\nMaria", approve: true });
    await connectGmail(true);
    handler = (call) => (call.provider === "groq" ? { throws: "network" } : radarWellBehaved(call));
    const board = await check();
    const m = board.open.find((x) => x.source === "pasted")!;
    await radar.act(maria, caller, { id: m.id, action: "edit", text: "CANARYREPLY thanks." });
    await status(radar.send(maria, caller, { id: m.id, version: m.version + 1, confirmed: true }));
    await radar.gmailDisconnect(maria, caller, {});
    const everything = [...lines, ...consoleLines].join("\n");
    expect(everything).toContain("a private message was \"sent\"");
    expect(everything).toContain("[radar] event=send_failed");
    expect(everything).not.toMatch(/canary|GMAILBODY|GMAILSUBJECT|nina|REFRESH-TOKEN|ACCESS-TOKEN|maria\.shop/i);
  });
});
