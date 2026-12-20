/**
 * Saved data in a database, as on a serverless host: the same behaviour as the
 * disk, shared between copies of the app, and never mistaken for empty when it
 * can't be reached. The database is a real Postgres engine on this machine.
 */
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createAccountService } from "@/lib/server/account/service";
import { createAccountSessions } from "@/lib/server/account/session";
import { createUsers } from "@/lib/server/account/users";
import { DEMO_OWNERS, seedDemo } from "@/lib/server/analytics/seed";
import { createAnalyticsStore } from "@/lib/server/analytics/store";
import { flowCookie, newFlow, openFlow, reopenFlow, sealFlow } from "@/lib/server/auth/google";
import { homeStart } from "@/lib/server/auth/route";
import { createLimiter } from "@/lib/server/sites/limits";
import { createOtpService } from "@/lib/server/sites/otp";
import { createSiteStore } from "@/lib/server/sites/store";
import { appendFile, databaseUrl, readdir as list, readFile, readFolder, rm as remove, stat, writeAtomic } from "@/lib/server/storage/files";
import { startNeonStandIn } from "./helpers/neon-stand-in.mjs";

const SECRET = "storage-test-secret-".repeat(3);
const [MARIA] = DEMO_OWNERS;
const [BAKERY] = MARIA.businesses;

let neon: Awaited<ReturnType<typeof startNeonStandIn>>;
let root: string;

beforeAll(async () => {
  neon = await startNeonStandIn();
});
afterAll(async () => {
  await neon.close();
});
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "essex-db-"));
  neon.state.down = false;
  await neon.db.query("DROP TABLE IF EXISTS essex_files");
  // A fresh folder each time, so each test's copy of the app makes the table again.
  for (const [name, value] of Object.entries({ ...neon.env(), SITES_DATA_DIR: root })) vi.stubEnv(name, value);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

const at = (...parts: string[]) => path.join(root, ...parts);
const missing = { code: "ENOENT" };

describe("files kept as database rows", () => {
  it("writes, reads, replaces and appends, bytes and all", async () => {
    const bytes = Buffer.from(Array.from({ length: 512 }, (_, i) => i % 256));
    await writeAtomic(at("assets", "shop", "a.png"), bytes);
    expect(await readFile(at("assets", "shop", "a.png"))).toEqual(bytes);
    await writeAtomic(at("records", "one.json"), '{"n":"é — 😀"}');
    await writeAtomic(at("records", "one.json"), '{"n":2}');
    expect(await readFile(at("records", "one.json"), "utf8")).toBe('{"n":2}');
    await appendFile(at("analytics", "shop", "events.jsonl"), "a\n");
    await appendFile(at("analytics", "shop", "events.jsonl"), "b\n");
    expect(await readFile(at("analytics", "shop", "events.jsonl"), "utf8")).toBe("a\nb\n");
    // Nothing went to the disk.
    expect(await readdir(root)).toEqual([]);
  });

  it("lists, reads folders and deletes the way a disk does", async () => {
    await expect(readFile(at("records", "nobody.json"))).rejects.toMatchObject(missing);
    await expect(list(at("records"))).rejects.toMatchObject(missing);
    await expect(stat(at("records"))).rejects.toMatchObject(missing);
    expect(await readFolder(at("records"))).toEqual([]);

    // "_" and "%" in names are ordinary characters, not patterns.
    await writeAtomic(at("analytics", "a_b", "profile.json"), "1");
    await writeAtomic(at("analytics", "a_b", "voice", "x.json"), "2");
    await writeAtomic(at("analytics", "axb", "profile.json"), "3");
    expect(await list(at("analytics"))).toEqual(["a_b", "axb"]);
    expect(await list(at("analytics", "a_b"))).toEqual(["profile.json", "voice"]);
    expect(await readFolder(at("analytics", "a_b"))).toEqual([{ name: "profile.json", text: "1" }]);

    const before = (await stat(at("analytics", "a_b"))).mtimeMs;
    await remove(at("analytics", "a_b", "voice", "x.json"), { force: true });
    expect((await stat(at("analytics", "a_b"))).mtimeMs).not.toBe(before);
    expect((await stat(at("analytics", "a_b", "profile.json"))).size).toBe(1);

    await remove(at("analytics", "a_b"), { force: true, recursive: true });
    expect(await list(at("analytics"))).toEqual(["axb"]);
    await expect(remove(root, { force: true, recursive: true })).rejects.toThrow("whole data folder");
  });

  it("uses a database only on a serverless host or when asked", () => {
    const url = "postgresql://u:p@host/db";
    expect(databaseUrl({ DATABASE_URL: url })).toBeNull();
    expect(databaseUrl({ VERCEL: "1" })).toBeNull();
    expect(databaseUrl({ VERCEL: "1", DATABASE_URL: url })).toBe(url);
    expect(databaseUrl({ VERCEL: "1", POSTGRES_URL: url })).toBe(url);
    expect(databaseUrl({ DATA_STORE: "database", DATABASE_URL: url })).toBe(url);
  });
});

/** One copy of the app: its own objects and memory, sharing only the database. */
function copyOfTheApp() {
  const store = createSiteStore(root);
  const sessions = createAccountSessions({ dir: at("account-sessions"), secret: SECRET });
  const users = createUsers({ dir: at("users"), secret: SECRET });
  const analytics = createAnalyticsStore(at("analytics"));
  const account = createAccountService({
    store,
    sessions,
    users,
    analytics,
    limiter: createLimiter(),
    otp: createOtpService({ secret: SECRET, sender: null }),
    claimReview: false,
    mailer: null,
    otpDevEcho: false,
    log: () => {},
  });
  return { store, sessions, users, analytics, account };
}

const person = (email: string) => ({ sub: `sub-${email}`, email, name: "A Person", authoritative: true });
const caller = { ip: "9.9.9.9" };

describe("signing in with Gmail across copies of the app", () => {
  it("a user signed in on one copy is signed in on every other, until they sign out", async () => {
    const [a, b, c] = [copyOfTheApp(), copyOfTheApp(), copyOfTheApp()];
    const { token } = await a.account.signInWithGoogle(caller, person("visitor@gmail.com"));
    await expect(b.account.current(caller, token)).resolves.toMatchObject({ email: "visitor@gmail.com", role: "user" });
    // Signing in again on another copy finds the same account.
    await c.account.signInWithGoogle(caller, person("visitor@gmail.com"));
    expect(await list(at("users"))).toHaveLength(1);
    await b.account.logout(caller, token);
    await expect(a.account.current(caller, token)).resolves.toBeNull();
  });

  it("an owner is an owner on every copy, including one that was already running", async () => {
    const early = copyOfTheApp();
    expect(await early.store.list()).toEqual([]);
    const seeder = copyOfTheApp();
    await seedDemo({ store: seeder.store, analytics: seeder.analytics, secret: SECRET });

    const { token, account } = await seeder.account.signInWithGoogle(caller, person(MARIA.email));
    expect(account.role).toBe("owner");
    await expect(early.account.current(caller, token)).resolves.toMatchObject({ role: "owner" });
    expect((await early.store.get(BAKERY))?.claimedBy).toBeTruthy();
  });

  it("a database that can't be reached is an error, never a sign-out or lost data", async () => {
    const a = copyOfTheApp();
    await seedDemo({ store: a.store, analytics: a.analytics, secret: SECRET });
    const { token } = await a.account.signInWithGoogle(caller, person(MARIA.email));
    const owner = (await a.analytics.tenant(BAKERY).profile())!.owner!;

    neon.state.down = true;
    await expect(a.account.current(caller, token)).rejects.toThrow();
    await expect(a.sessions.get(token)).rejects.toThrow();
    await expect(a.store.list()).rejects.toThrow();
    await expect(a.users.byEmail("a".repeat(64))).rejects.toThrow();
    await expect(a.analytics.claim(BAKERY, "somebody-else")).rejects.toThrow();
    await expect(a.analytics.tenant(BAKERY).radar.settings()).rejects.toThrow();

    neon.state.down = false;
    await expect(copyOfTheApp().account.current(caller, token)).resolves.toMatchObject({ role: "owner" });
    expect((await a.analytics.tenant(BAKERY).profile())?.owner).toBe(owner);
  }, 20_000);
});

describe("starting a Google sign-in", () => {
  const request = (url: string, headers: Record<string, string> = {}) => new Request(url, { headers });
  const START = "/api/auth/google/start";

  it("moves to the address Google sends people back to, once", () => {
    const home = "https://essex.example";
    expect(homeStart(request("https://preview-123.vercel.app" + START), home, START)).toBe(`${home}${START}?moved=1`);
    expect(homeStart(request("https://essex.example" + START), home, START)).toBeNull();
    expect(homeStart(request("http://internal" + START, { "x-forwarded-host": "essex.example", "x-forwarded-proto": "https" }), home, START)).toBeNull();
    expect(homeStart(request("https://preview-123.vercel.app" + START + "?moved=1"), home, START)).toBeNull();
    expect(homeStart(request("https://anywhere.example" + START), undefined, START)).toBeNull();
  });

  it("carries on an attempt that is still open, so a second tab doesn't spoil the first", () => {
    const flow = newFlow();
    const cookie = sealFlow(flow, SECRET, 1_000);
    expect(reopenFlow(cookie, SECRET, 2_000)).toEqual(flow);
    expect(openFlow(sealFlow(reopenFlow(cookie, SECRET, 2_000)!, SECRET, 2_000), flow.state, SECRET, 3_000)).toEqual(flow);
    expect(reopenFlow(cookie, SECRET, 1_000 + 11 * 60_000)).toBeNull();
    expect(reopenFlow(`${cookie}x`, SECRET, 2_000)).toBeNull();
    expect(reopenFlow(undefined, SECRET, 2_000)).toBeNull();
    expect(reopenFlow("junk.junk", SECRET, 2_000)).toBeNull();
    expect(flowCookie(cookie, true)).toContain("Secure");
  });
});
