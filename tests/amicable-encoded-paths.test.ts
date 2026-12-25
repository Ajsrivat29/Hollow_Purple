/**
 * Amicable's router decodes percent-encoding, so the door has to judge the same
 * path the router will. No model is ever called.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createAccountSessions, ACCOUNT_COOKIE } from "@/lib/server/account/session";
import { amicableBusinessId } from "@/lib/server/amicable/ids";
import { createAmicableService, type AmicableService } from "@/lib/server/amicable/service";
import { DEMO_OWNERS, seedDemo } from "@/lib/server/analytics/seed";
import { createAnalyticsStore } from "@/lib/server/analytics/store";
import { createLimiter } from "@/lib/server/sites/limits";
import { createOtpService, normalizeContact } from "@/lib/server/sites/otp";
import { createSiteStore } from "@/lib/server/sites/store";

const SECRET = "amicable-path-test-secret-".repeat(3);
const ORIGIN = "http://localhost:3000";
const [MARIA] = DEMO_OWNERS;
const BAKERY = "demo-liv-bakery";

let dir: string;
let door: AmicableService;
let token: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "essex-amicable-path-"));
  const store = createSiteStore(dir);
  const analytics = createAnalyticsStore(path.join(dir, "analytics"), () => undefined);
  const sessions = createAccountSessions({ dir: path.join(dir, "account-sessions"), secret: SECRET });
  await seedDemo({ store, analytics, secret: SECRET, now: Date.now() });
  const contactHash = createOtpService({ secret: SECRET, sender: null }).contactHash(normalizeContact(MARIA.email));
  token = await sessions.create({ contactHash, email: MARIA.email, active: BAKERY });
  door = createAmicableService({ store, sessions, analytics, limiter: createLimiter(Date.now), dataDir: dir, claimReview: false, mailer: null, appUrl: ORIGIN });
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const owner = (suffix: string, method = "GET") =>
  door.owner(
    new Request(`${ORIGIN}/api/b/${amicableBusinessId(BAKERY)}${suffix}`, {
      method,
      headers: { host: "localhost:3000", cookie: `${ACCOUNT_COOKIE}=${token}`, ...(method === "GET" ? {} : { origin: ORIGIN, "content-type": "application/json" }) },
      ...(method === "GET" ? {} : { body: "{}" }),
    }),
  );

describe("percent-encoded paths", () => {
  it("can't be used to reach team sharing", async () => {
    expect((await owner("/team")).status).toBe(404);
    expect((await owner("/%74eam")).status).toBe(404);
  });

  it("can't be used to step around the model and speech limits", async () => {
    for (const route of ["/%61ssistant", "/%74ts", "/assistan%74", "/write/%65mail"]) {
      expect((await owner(route, "POST")).status, route).toBe(404);
    }
  });
});
