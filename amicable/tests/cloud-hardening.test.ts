// Cloud storage when Supabase misbehaves: a refused key, outages, a missing table, a forged cookie,
// and the setup mistakes that used to fail silently. The fake Supabase here can fail on demand and
// records every call, so the tests can say what the server did (and didn't) ask for.
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb } from "../server/db";
import { AI } from "../server/ai/client";
import { Services } from "../server/services";
import { buildApp } from "../server/app";
import { CloudSync, supabaseHeaders } from "../server/cloudSync";
import { deployWarnings } from "../server/deployCheck";
import { Mailer } from "../server/mailer";
import { Caller } from "../server/caller";

const SECRET = "test-secret-0123456789abcdef";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete process.env.SESSION_SECRET;
});

interface Call { method: string; url: string; headers: Record<string, string> }
/** Turn a failure on by setting a field; leave it undefined for normal behaviour. */
interface Failures {
  /** HTTP status for reading a stored file (GET /storage/v1/object). */
  read?: number;
  /** HTTP status for writing a stored file. */
  write?: number;
  /** HTTP status for reading a table (the health check's probe). */
  tableRead?: number;
  /** HTTP status for writing table rows. */
  tableWrite?: number;
  /** Number of bucket-create calls that fail with a network error before they start working. */
  bucketThrows?: number;
  /** HTTP status for the bucket-create call. */
  bucket?: number;
}

function fakeSupabase() {
  const files = new Map<string, string>();
  const calls: Call[] = [];
  const fail: Failures = {};
  const fetchFn = async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    const method = init?.method ?? "GET";
    calls.push({ method, url: u, headers: { ...(init?.headers as Record<string, string> | undefined) } });
    if (u.endsWith("/storage/v1/bucket")) {
      if (fail.bucketThrows) { fail.bucketThrows -= 1; throw new TypeError("fetch failed"); }
      return new Response("{}", { status: fail.bucket ?? 200 });
    }
    if (u.includes("/rest/v1/")) {
      const status = method === "GET" ? fail.tableRead ?? 200 : fail.tableWrite ?? 201;
      return new Response(status < 300 ? (method === "GET" ? "[]" : null) : JSON.stringify({ message: "nope" }), { status });
    }
    const key = u.split("/storage/v1/object/amicable/")[1].split("?")[0];
    if (method === "DELETE") { files.delete(key); return new Response("{}", { status: 200 }); }
    if (method === "POST") {
      if (fail.write) return new Response(JSON.stringify({ error: "boom" }), { status: fail.write });
      files.set(key, String(init?.body));
      return new Response("{}", { status: 200 });
    }
    if (fail.read) return new Response(JSON.stringify({ message: "boom" }), { status: fail.read });
    const hit = files.get(key);
    return hit ? new Response(hit, { status: 200 }) : new Response('{"statusCode":"404","error":"not_found"}', { status: 400 });
  };
  /** Storage reads (GET) of a file whose path starts with this. */
  const reads = (prefix: string) => calls.filter((c) => c.method === "GET" && c.url.includes(`/storage/v1/object/amicable/${prefix}`));
  return { files, calls, fail, fetchFn, reads };
}

async function instance(key = "service-key") {
  const db = openDb(":memory:");
  const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), "amicable-hardening-"));
  const s = new Services({ db, ai: new AI({ client: null, db }), uploadsDir, mailer: new Mailer(null, null), caller: new Caller(null) });
  const cloud = new CloudSync(db, "https://fake.supabase.co", key, (bid) => s.forgetBusiness(bid));
  const { app } = await buildApp({ services: s, ordersPer10Min: 1000, appUrl: "https://amicable.test", cloud });
  return { s, app, cloud };
}

const NEW_ACCOUNT = { name: "Sam", email: "sam@lahmacun.example", password: "password123", business: { name: "Lahmacun And Skewers", categories: ["restaurant"], timezone: "America/New_York" } };

type App = Awaited<ReturnType<typeof instance>>["app"];
async function register(app: App) {
  const reg = await app.inject({ method: "POST", url: "/api/auth/register", payload: NEW_ACCOUNT });
  expect(reg.statusCode).toBe(201);
  return { bid: reg.json().createdBusinessId as string, uid: reg.json().user.id as string, cookie: { sd_session: reg.cookies.find((c) => c.name === "sd_session")!.value } };
}

function setup() {
  process.env.SESSION_SECRET = SECRET;
  vi.useFakeTimers({ toFake: ["Date"] });
  const store = fakeSupabase();
  vi.stubGlobal("fetch", store.fetchFn);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  return store;
}

describe("which key goes in which header", () => {
  it("legacy JWT keys go in both headers; sb_secret_ keys go in apikey only", () => {
    const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const jwt = `${part({ alg: "HS256" })}.${part({ role: "service_role" })}.fakesig`; // a made-up legacy-style key
    expect(supabaseHeaders(jwt)).toEqual({ apikey: jwt, Authorization: `Bearer ${jwt}` });
    expect(supabaseHeaders("sb_secret_abc123")).toEqual({ apikey: "sb_secret_abc123" });
    expect(supabaseHeaders("sb_secret_abc123", { "x-upsert": "true" })).toEqual({ apikey: "sb_secret_abc123", "x-upsert": "true" });
  });

  it("a new-style key is never sent as a Bearer token on any call", async () => {
    const store = setup();
    const a = await instance("sb_secret_abc123");
    await register(a.app);
    expect(store.calls.length).toBeGreaterThan(3);
    expect(store.calls.every((c) => c.headers.apikey === "sb_secret_abc123" && c.headers.Authorization === undefined)).toBe(true);
  });
});

describe("/api/health says whether cloud storage really works", () => {
  it("is off without Supabase, ok with a healthy one", async () => {
    setup();
    const db = openDb(":memory:");
    const s = new Services({ db, ai: new AI({ client: null, db }), uploadsDir: fs.mkdtempSync(path.join(os.tmpdir(), "amicable-hardening-")), mailer: new Mailer(null, null), caller: new Caller(null) });
    const bare = (await buildApp({ services: s })).app;
    expect((await bare.inject({ method: "GET", url: "/api/health" })).json()).toMatchObject({ ok: true, cloud: "off" });
    const a = await instance();
    expect((await a.app.inject({ method: "GET", url: "/api/health" })).json()).toMatchObject({ ok: true, cloud: "ok" });
  });

  it("is error when the key is refused, and says what to do (in the log detail, never in the public answer)", async () => {
    const store = setup();
    store.fail.tableRead = 401;
    const a = await instance();
    const res = (await a.app.inject({ method: "GET", url: "/api/health" })).json();
    expect(res.cloud).toBe("error");
    expect(JSON.stringify(res)).not.toMatch(/secret|key refused/i);
    expect((await a.cloud.health()).detail).toMatch(/HTTP 401.*service_role/);
  });

  it("is error when the table was never created, naming the migration", async () => {
    const store = setup();
    store.fail.tableRead = 404;
    const a = await instance();
    const h = await a.cloud.health();
    expect(h.state).toBe("error");
    expect(h.detail).toMatch(/0001_amicable\.sql/);
  });

  it("is error when the bucket can't be made, and recovers once it can (the probe is reused for 30 s, a failure counts for 5 minutes)", async () => {
    const store = setup();
    store.fail.bucket = 403;
    const a = await instance();
    expect((await a.cloud.health()).state).toBe("error");
    store.fail.bucket = undefined;
    expect((await a.cloud.health()).state).toBe("error"); // still the saved answer
    vi.setSystemTime(Date.now() + 31_000);
    expect((await a.cloud.health()).state).toBe("error"); // the probe works now, but the failed bucket call still counts for 5 minutes
    vi.setSystemTime(Date.now() + 6 * 60_000);
    expect((await a.cloud.health()).state).toBe("ok");
  });

  it("a bucket that already exists (409, or 400 'already exists') counts as ready", async () => {
    const store = setup();
    store.fail.bucket = 409;
    expect((await (await instance()).cloud.health()).state).toBe("ok");
    store.fail.bucket = 400;
    const b = await instance();
    const orig = store.fetchFn;
    vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) =>
      String(url).endsWith("/storage/v1/bucket") ? new Response('{"message":"The resource already exists"}', { status: 400 }) : orig(url, init));
    expect((await b.cloud.health()).state).toBe("ok");
  });
});

describe("a save that fails is not silent", () => {
  it("still answers the person, but flags the response, logs an error, and turns health to error for a few minutes", async () => {
    const store = setup();
    const a = await instance();
    store.fail.write = 500;
    const reg = await a.app.inject({ method: "POST", url: "/api/auth/register", payload: NEW_ACCOUNT });
    expect(reg.statusCode).toBe(201);
    expect(reg.headers["x-amicable-cloud"]).toBe("save-failed");
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("[cloud] save failed"));
    expect((await a.app.inject({ method: "GET", url: "/api/health" })).json().cloud).toBe("error");

    store.fail.write = undefined;
    vi.setSystemTime(Date.now() + 6 * 60_000);
    expect((await a.app.inject({ method: "GET", url: "/api/health" })).json().cloud).toBe("ok");
  });

  it("a normal save carries no warning header", async () => {
    setup();
    const a = await instance();
    const reg = await a.app.inject({ method: "POST", url: "/api/auth/register", payload: NEW_ACCOUNT });
    expect(reg.headers["x-amicable-cloud"]).toBeUndefined();
  });

  it("a missing table or refused key on the table mirror is an error; a unique-value clash (409) is only a warning", async () => {
    const store = setup();
    const a = await instance();
    store.fail.tableWrite = 404;
    await register(a.app);
    expect(console.error).toHaveBeenCalledWith(expect.stringMatching(/\[cloud\] table amicable_\w+: HTTP 404.*0001_amicable\.sql/));
    expect((await a.app.inject({ method: "GET", url: "/api/health" })).json().cloud).toBe("error");

    const store2 = setup();
    store2.fail.tableWrite = 409;
    const b = await instance();
    await register(b.app);
    expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/conflict/));
    expect((await b.app.inject({ method: "GET", url: "/api/health" })).json().cloud).toBe("ok");
  });
});

describe("a bucket that couldn't be created is retried, not given up on", () => {
  it("one network blip at the first save doesn't leave this server without a bucket for good", async () => {
    const store = setup();
    store.fail.bucketThrows = 1;
    const a = await instance();
    const { bid, cookie } = await register(a.app);
    const bucketCalls = () => store.calls.filter((c) => c.method === "POST" && c.url.endsWith("/storage/v1/bucket")).length;
    expect(bucketCalls()).toBe(2); // the try that failed, then the next save's try that worked
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("[cloud] bucket amicable"));
    // Once it worked it's remembered: later saves don't ask again.
    const put = await a.app.inject({ method: "PUT", url: `/api/b/${bid}/profile`, cookies: cookie, payload: { name: "Lahmacun & Skewers" } });
    expect(put.statusCode).toBe(200);
    expect(bucketCalls()).toBe(2);
  });
});

describe("when saved accounts can't be reached, sign-in tells the truth", () => {
  it("answers 503 (not 'wrong password', not a duplicate account) for an account this server doesn't have", async () => {
    const store = setup();
    const a = await instance();
    await register(a.app);
    const b = await instance();
    store.fail.read = 500;

    const login = await b.app.inject({ method: "POST", url: "/api/auth/login", payload: { email: NEW_ACCOUNT.email, password: NEW_ACCOUNT.password } });
    expect(login.statusCode).toBe(503);
    expect(login.json().error).toMatch(/try again/i);
    const again = await b.app.inject({ method: "POST", url: "/api/auth/register", payload: NEW_ACCOUNT });
    expect(again.statusCode).toBe(503);
    expect(b.s.db.prepare("SELECT COUNT(*) AS n FROM users WHERE email = ?").get(NEW_ACCOUNT.email)).toEqual({ n: 0 });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("[cloud] read email/"));
  });

  it("an email that really doesn't exist anywhere still gets the normal wrong-password answer", async () => {
    setup();
    const b = await instance();
    const login = await b.app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "nobody@example.com", password: "password123" } });
    expect(login.statusCode).toBe(401);
  });

  it("an account this server already has still signs in during an outage", async () => {
    const store = setup();
    const a = await instance();
    await register(a.app);
    store.fail.read = 500;
    const login = await a.app.inject({ method: "POST", url: "/api/auth/login", payload: { email: NEW_ACCOUNT.email, password: NEW_ACCOUNT.password } });
    expect(login.statusCode).toBe(200);
  });

  it("a reset link this server hasn't seen is a 503 during an outage, not 'invalid link'", async () => {
    const store = setup();
    const b = await instance();
    store.fail.read = 500;
    const res = await b.app.inject({ method: "POST", url: "/api/auth/reset", payload: { token: "x".repeat(43), password: "new-password-456" } });
    expect(res.statusCode).toBe(503);
  });
});

describe("a forged or stranger's request makes this server fetch nothing", () => {
  it("a session cookie with a bad signature doesn't pull that user's saved account", async () => {
    const store = setup();
    const a = await instance();
    const { uid, cookie } = await register(a.app);
    const b = await instance();

    const payload = Buffer.from(JSON.stringify({ u: uid, e: Date.now() + 1e9, i: Date.now() })).toString("base64url");
    const forged = await b.app.inject({ method: "GET", url: "/api/auth/me", cookies: { sd_session: `v1.${payload}.not-the-signature` } });
    expect(forged.json().user ?? null).toBeNull();
    expect(store.reads(`user/${uid}`)).toHaveLength(0);
    expect(b.s.db.prepare("SELECT COUNT(*) AS n FROM users WHERE id = ?").get(uid)).toEqual({ n: 0 });

    // The real cookie does load it (so the test above is checking something).
    const real = await b.app.inject({ method: "GET", url: "/api/auth/me", cookies: cookie });
    expect(real.json().user?.id).toBe(uid);
    expect(store.reads(`user/${uid}`).length).toBeGreaterThan(0);
  });

  it("someone not signed in asking for a business id doesn't make this server load it; a signed-in member does; a Twilio webhook does", async () => {
    const store = setup();
    const a = await instance();
    const { bid, cookie } = await register(a.app);
    const b = await instance();

    const stranger = await b.app.inject({ method: "GET", url: `/api/b/${bid}/team` });
    expect(stranger.statusCode).toBe(401);
    expect(store.reads(`ver/${bid}`)).toHaveLength(0);
    expect(store.reads(`biz/${bid}`)).toHaveLength(0);

    const member = await b.app.inject({ method: "GET", url: `/api/b/${bid}/team`, cookies: cookie });
    expect(member.statusCode).toBe(200);
    expect(store.reads(`ver/${bid}`).length).toBeGreaterThan(0);

    const c = await instance();
    await c.app.inject({ method: "POST", url: `/api/b/${bid}/hooks/twilio/call-status`, payload: { CallSid: "CA1", CallStatus: "completed" } });
    expect(store.reads(`ver/${bid}`).length).toBeGreaterThan(1);
  });
});

describe("deployWarnings: setup mistakes said out loud", () => {
  const GOOD_URL = "https://abcd1234.supabase.co";
  const jwt = (role: string) => `${Buffer.from(JSON.stringify({ alg: "HS256" })).toString("base64url")}.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.fakesig`;
  const good = { SUPABASE_URL: GOOD_URL, SUPABASE_SERVICE_ROLE_KEY: jwt("service_role"), SESSION_SECRET: SECRET };

  it("nothing to say when it's set up right, on Vercel or not; and nothing for a plain local run", () => {
    expect(deployWarnings(good, true)).toEqual([]);
    expect(deployWarnings(good, false)).toEqual([]);
    expect(deployWarnings({ ...good, SUPABASE_SERVICE_ROLE_KEY: "sb_secret_abc" }, true)).toEqual([]);
    expect(deployWarnings({}, false)).toEqual([]);
  });

  it("on Vercel with no Supabase settings it says accounts are NOT shared", () => {
    const w = deployWarnings({ SESSION_SECRET: SECRET }, true);
    expect(w).toHaveLength(1);
    expect(w[0]).toMatch(/NOT shared/);
  });

  it("one of the two settings missing says which", () => {
    expect(deployWarnings({ ...good, SUPABASE_SERVICE_ROLE_KEY: undefined }, false).join(" ")).toMatch(/SUPABASE_SERVICE_ROLE_KEY is missing/);
    expect(deployWarnings({ ...good, SUPABASE_URL: undefined }, false).join(" ")).toMatch(/SUPABASE_URL is missing/);
  });

  it("a public (anon or publishable) key is caught, and so is a pasted 'Bearer '", () => {
    expect(deployWarnings({ ...good, SUPABASE_SERVICE_ROLE_KEY: jwt("anon") }, true).join(" ")).toMatch(/public key/);
    expect(deployWarnings({ ...good, SUPABASE_SERVICE_ROLE_KEY: "sb_publishable_abc" }, true).join(" ")).toMatch(/public key/);
    expect(deployWarnings({ ...good, SUPABASE_SERVICE_ROLE_KEY: `Bearer ${jwt("service_role")}` }, true).join(" ")).toMatch(/Bearer/);
  });

  it("a URL with a path or no scheme is caught", () => {
    expect(deployWarnings({ ...good, SUPABASE_URL: `${GOOD_URL}/rest/v1` }, true).join(" ")).toMatch(/project URL only/);
    expect(deployWarnings({ ...good, SUPABASE_URL: "abcd1234.supabase.co" }, true).join(" ")).toMatch(/https:\/\//);
  });

  it("a missing or short SESSION_SECRET is caught once cloud storage is on (or on Vercel)", () => {
    expect(deployWarnings({ ...good, SESSION_SECRET: undefined }, false).join(" ")).toMatch(/SESSION_SECRET/);
    expect(deployWarnings({ ...good, SESSION_SECRET: "short" }, true).join(" ")).toMatch(/SESSION_SECRET/);
  });
});
