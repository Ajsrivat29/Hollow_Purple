import { readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";

import { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { APP_REFERRER_SOURCE, APP_SECURITY_SOURCE, buildAppCsp, securityHeaderRules } from "@/lib/security-headers";
import { appendSpace, attrOf, bodyOf, parseHtml, queryAll, queryOne, removeElements, textOf } from "@/lib/server/places/html-dom";
import { safeWebUrl } from "@/lib/server/places/osm-normalize";
import { sanitizeOsmPayload, stripTrackingFromUrlValue } from "@/lib/server/places/url-clean";
import { clientIp, HttpError } from "@/lib/server/sites/http";
import { createLimiter, POLICIES } from "@/lib/server/sites/limits";
import type { Query } from "@/lib/server/storage/files";
import { createPostgresRateLimitStore, RATE_LIMIT_TABLE } from "@/lib/server/storage/rate-limit-store";
import nextConfig from "../next.config";
import { safeWebUrl as scriptSafeWebUrl } from "../scripts/lib/util.mts";

describe("HTML DOM helper (css-select 7 / css-what 8.1+)", () => {
  it("parses fragments, removes hidden/script tags, reads attrs, and inserts block spacing", () => {
    const doc = parseHtml(
      '<TITLE>Test Shop</TITLE><meta PROPERTY="og:site_name" CONTENT="Test Shop"><script>alert(1)</script><style>.x{}</style><div hidden>secret</div><p>10 Elm St</p><a HREF="tel:973-555-0100">Call us</a>',
    );
    expect(textOf(queryOne(doc, "title"))).toBe("Test Shop");
    expect(attrOf(queryOne(doc, 'meta[property="og:site_name"]'), "content")).toBe("Test Shop");
    expect(attrOf(queryOne(doc, 'a[href^="tel:"]'), "href")).toBe("tel:973-555-0100");
    removeElements(doc, "script, style, template, [hidden]");
    appendSpace(doc, "p, a");
    const text = textOf(bodyOf(doc)).replace(/\s+/g, " ").trim();
    expect(text).toBe("10 Elm St Call us");
    expect(text).not.toContain("alert(1)");
    expect(text).not.toContain("secret");
    expect(queryAll(doc, "script")).toHaveLength(0);
  });
});

describe("URL tracking/token stripping and snapshot hygiene", () => {
  it("strips rwg_token and common tracking params while keeping functional params", () => {
    const raw = "https://shop.example/order?rwg_token=FAKE_TEST_VALUE&StoreNumber=42&utm_source=maps&fbclid=abc&page=2&itok=keep";
    const expected = "https://shop.example/order?StoreNumber=42&page=2&itok=keep";
    expect(safeWebUrl(raw)).toBe(expected);
    expect(stripTrackingFromUrlValue("https://shop.example/?id=a;b&value=a%20b&%72wg_token=FAKE").value)
      .toBe("https://shop.example/?id=a;b&value=a%20b");
    expect(scriptSafeWebUrl(raw)).toBe(expected);
    expect(safeWebUrl("https://shop.example/?RWG_TOKEN=FAKE_TEST_VALUE")).toBe("https://shop.example/");
    expect(stripTrackingFromUrlValue("https://shop.example/?id=7")).toEqual({ value: "https://shop.example/?id=7", changed: false });
    expect(stripTrackingFromUrlValue("https://shop.example/?rwg_token=FAKE;https://other.example/?utm_medium=social&id=1")).toEqual({
      value: "https://shop.example/;https://other.example/?id=1",
      changed: true,
    });
  });

  it("sanitizes Overpass payloads before caching", () => {
    const payload: { elements: { tags: Record<string, string> }[] } = {
      elements: [
        { tags: { name: "A", website: "https://a.example/?rwg_token=FAKE", phone: "973-555-0100" } },
        { tags: { name: "B", website: "https://b.example/?storeId=5" } },
      ],
    };
    expect(sanitizeOsmPayload(payload)).toBe(true);
    expect(payload.elements[0].tags.website).toBe("https://a.example/");
    expect(payload.elements[1].tags.website).toBe("https://b.example/?storeId=5");
    expect(sanitizeOsmPayload(payload)).toBe(false);
  });

  it("keeps the bundled OSM snapshot free of rwg_token and tracking params", () => {
    const gz = readFileSync(path.join(process.cwd(), "data", "snapshot", "osm-essex.json.gz"));
    const json = gunzipSync(gz).toString("utf8");
    expect(json).not.toMatch(/rwg_token|utm_source|utm_medium|y_source|mibextid|cmpid|sdref/i);
    const parsed = JSON.parse(json) as { elements: unknown[] };
    expect(parsed.elements.length).toBeGreaterThan(2000);
  });
});

describe("app-wide security headers and CSP", () => {
  const matches = (source: string, pathname: string) => {
    const inner = source.slice(1); // strip leading /
    return new RegExp(`^/${inner}$`).test(pathname);
  };

  it("builds strict production CSP compatible with Google sign-in and maps", () => {
    const csp = buildAppCsp({ production: true, googleOidcBaseUrl: "http://127.0.0.1:4011" });
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).not.toContain("127.0.0.1:4011");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("upgrade-insecure-requests");
    expect(csp).toContain("https://accounts.google.com/gsi/client");
    expect(csp).toContain("https://tiles.openfreemap.org");
    expect(csp).toContain("https://maps.googleapis.com");
    expect(csp).toContain("worker-src 'self' blob:");

    const rules = securityHeaderRules({ production: true });
    expect(rules[2].headers.map((h) => h.key)).toContain("Strict-Transport-Security");
    expect(rules[0].headers.find((h) => h.key === "X-Frame-Options")?.value).toBe("DENY");
    expect(rules[0].headers.find((h) => h.key === "X-Content-Type-Options")?.value).toBe("nosniff");
    expect(rules[0].headers.find((h) => h.key === "Cross-Origin-Opener-Policy")?.value).toBe("same-origin-allow-popups");
    expect(rules[0].headers.find((h) => h.key === "Permissions-Policy")?.value).toContain("geolocation=(self)");
    expect(rules[0].headers.find((h) => h.key === "Permissions-Policy")?.value).toContain("microphone=(self)");
    expect(rules[0].headers.find((h) => h.key === "Permissions-Policy")?.value).toContain("camera=()");
  });

  it("allows local OIDC mock and unsafe-eval only outside production, without HSTS", () => {
    const csp = buildAppCsp({ production: false, googleOidcBaseUrl: "http://127.0.0.1:4011" });
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).toContain("http://127.0.0.1:4011");
    expect(csp).not.toContain("upgrade-insecure-requests");

    const rules = securityHeaderRules({ production: false });
    expect(rules[0].headers.map((h) => h.key)).not.toContain("Strict-Transport-Security");
  });

  it("preserves route-specific headers on /b/* and OAuth callbacks while covering app routes", async () => {
    const configured = await nextConfig.headers!();
    expect(configured).toHaveLength(2);

    for (const covered of ["/", "/account", "/dashboard", "/build/demo-1", "/business-tools/demo-1", "/b/my-shop/opt-out", "/api/search", "/api/assist/brief"]) {
      expect(matches(APP_SECURITY_SOURCE, covered), `security ${covered}`).toBe(true);
      expect(matches(APP_REFERRER_SOURCE, covered), `referrer ${covered}`).toBe(true);
    }
    for (const routeSpecific of ["/b/my-shop", "/b/my-shop/contact", "/b/assets/demo-1/photo.png"]) {
      expect(matches(APP_SECURITY_SOURCE, routeSpecific), `exclude security ${routeSpecific}`).toBe(false);
      expect(matches(APP_REFERRER_SOURCE, routeSpecific), `exclude referrer ${routeSpecific}`).toBe(false);
    }
    for (const callback of ["/api/auth/google/start", "/api/auth/google/callback", "/api/radar/gmail/callback"]) {
      expect(matches(APP_SECURITY_SOURCE, callback), `security on callback ${callback}`).toBe(true);
      expect(matches(APP_REFERRER_SOURCE, callback), `preserve no-referrer on ${callback}`).toBe(false);
    }
  });
});

describe("trusted proxy clientIp handling", () => {
  const req = (headers: Record<string, string>) => new Request("https://essex.example/api/search", { headers });

  it("prefers Vercel's edge header", () => {
    expect(
      clientIp(req({ "x-vercel-forwarded-for": "203.0.113.9", "x-forwarded-for": "1.1.1.1, 203.0.113.9" }), { VERCEL: "1", NODE_ENV: "production" }),
    ).toBe("203.0.113.9");
    expect(
      clientIp(req({ "x-forwarded-for": "203.0.113.10" }), { VERCEL: "1", NODE_ENV: "production" }),
    ).toBe("203.0.113.10");
  });

  it("counts TRUSTED_PROXY_HOPS from the right off Vercel", () => {
    expect(
      clientIp(req({ "x-forwarded-for": "9.9.9.9, 198.51.100.4" }), { TRUSTED_PROXY_HOPS: "1", NODE_ENV: "production" }),
    ).toBe("198.51.100.4");
    expect(
      clientIp(req({ "x-forwarded-for": "9.9.9.9, 198.51.100.4, 10.0.0.1" }), { TRUSTED_PROXY_HOPS: "2", NODE_ENV: "production" }),
    ).toBe("198.51.100.4");
    expect(
      clientIp(req({ "x-forwarded-for": "9.9.9.9" }), { TRUSTED_PROXY_HOPS: "0", NODE_ENV: "production" }),
    ).toBe("untrusted");
  });

  it("keeps hop positions and canonicalizes IPv6 addresses", () => {
    const env = { NODE_ENV: "production", TRUSTED_PROXY_HOPS: "2" };
    expect(clientIp(req({ "x-forwarded-for": "203.0.113.4, invalid, 10.0.0.1", "x-real-ip": "203.0.113.6" }), env)).toBe("untrusted");
    expect(clientIp(req({ "x-forwarded-for": "2001:0db8:0:0:0:0:0:1, 10.0.0.1" }), env)).toBe("2001:db8::1");
  });

  it("refuses untrusted forwarding headers in production off Vercel without TRUSTED_PROXY_HOPS", () => {
    expect(clientIp(req({ "x-forwarded-for": "203.0.113.5", "x-real-ip": "203.0.113.6" }), { NODE_ENV: "production" })).toBe("untrusted");
  });

  it("keeps leftmost valid IP in local development / E2E tests and rejects garbage", () => {
    expect(clientIp(req({ "x-forwarded-for": "10.203.1.2, 127.0.0.1" }), { NODE_ENV: "development" })).toBe("10.203.1.2");
    expect(clientIp(req({ "x-forwarded-for": "not-an-ip, ::ffff:192.0.2.5" }), { NODE_ENV: "development" })).toBe("192.0.2.5");
    expect(clientIp(req({ "x-forwarded-for": "garbage" }), { NODE_ENV: "development" })).toBe("local");
  });
});

describe("shared multi-instance Postgres rate limiting", () => {
  let db: PGlite;
  let down = false;
  const secret = "s".repeat(32);
  let t = 1_700_000_000_000;

  beforeAll(async () => {
    db = new PGlite();
    await db.waitReady;
  });
  afterAll(async () => {
    await db?.close();
  });
  beforeEach(async () => {
    down = false;
    await db.query(`DROP TABLE IF EXISTS ${RATE_LIMIT_TABLE}`);
    t = 1_700_000_000_000;
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function makePair() {
    const query: Query = async (sql, params) => {
      if (down) throw new Error("Test datastore unavailable");
      return (await db.query<Record<string, unknown>>(sql, params)).rows;
    };
    const storeA = createPostgresRateLimitStore(query);
    const storeB = createPostgresRateLimitStore(query);
    const instanceA = createLimiter(() => t, undefined, { store: storeA, secret });
    const instanceB = createLimiter(() => t, undefined, { store: storeB, secret });
    return { instanceA, instanceB };
  }

  it("enforces sliding-window Assist and interactive AI quotas across separate instances", async () => {
    const { instanceA, instanceB } = makePair();
    const policy = { max: 3, windowMs: 60_000 };
    expect((await instanceA.checkAsync("assist:ai:biz-1", policy)).ok).toBe(true);
    expect((await instanceB.checkAsync("assist:ai:biz-1", policy)).ok).toBe(true);
    expect((await instanceA.checkAsync("assist:ai:biz-1", policy)).ok).toBe(true);
    const blocked = await instanceB.checkAsync("assist:ai:biz-1", policy);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);

    // Keys stored in Postgres must be hashed, never raw identifiers.
    const rows = await db.query<{ key: string }>(`SELECT key FROM ${RATE_LIMIT_TABLE}`);
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].key).not.toContain("biz-1");
    expect(rows.rows[0].key).toMatch(/^[0-9a-f]{64}$/);

    // Once the window rolls past, requests are allowed again.
    t += 61_000;
    expect((await instanceB.checkAsync("assist:ai:biz-1", policy)).ok).toBe(true);
  });

  it("atomically enforces concurrent bursts across instances", async () => {
    const { instanceA, instanceB } = makePair();
    const policy = POLICIES.generateBusiness; // max 4 per hour
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => (i % 2 === 0 ? instanceA : instanceB).checkAsync("tool:ip:203.0.113.7", policy)),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(4);
    expect(results.filter((r) => !r.ok)).toHaveLength(6);
  });

  it("enforces high-ceiling fixed-window quotas across instances", async () => {
    const { instanceA, instanceB } = makePair();
    const policy = { max: 502, windowMs: 60_000 };
    expect((await instanceA.checkAsync("ai:jobs:all", policy, 300)).ok).toBe(true);
    expect((await instanceB.checkAsync("ai:jobs:all", policy, 202)).ok).toBe(true);
    expect((await instanceA.checkAsync("ai:jobs:all", policy, 1)).ok).toBe(false);
    t += 60_000;
    expect((await instanceB.checkAsync("ai:jobs:all", policy, 1)).ok).toBe(true);
  });

  it("fails closed with 503 when the shared datastore is unavailable", async () => {
    const { instanceA } = makePair();
    vi.spyOn(console, "error").mockImplementation(() => {});
    down = true;
    await expect(instanceA.checkAsync("tool:model-calls", { max: 120, windowMs: 86_400_000 })).rejects.toMatchObject<Partial<HttpError>>({
      status: 503,
      code: "UPSTREAM_ERROR",
    });
    await expect(instanceA.enforceAsync([["assist:ai:biz-1", POLICIES.assistAiBusiness]])).rejects.toMatchObject<Partial<HttpError>>({
      status: 503,
      code: "UPSTREAM_ERROR",
    });
  });
});
