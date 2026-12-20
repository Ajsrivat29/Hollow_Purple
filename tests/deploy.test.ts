/**
 * Deployment settings: everything comes from the environment, production refuses
 * an incomplete setup by variable name, /health is honest and shows no values,
 * and only the site's own origin plus ALLOWED_ORIGINS may make cross-site requests.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { loadServerEnv, parseOrigins } from "@/lib/server/env";
import { healthOf } from "@/lib/server/health";
import { assertSameOrigin } from "@/lib/server/sites/http";

const SECRET = "s".repeat(40);
const KEYS = {
  GROQ_API_KEY: "groq-test-key-0000000000000000",
  GEMINI_API_KEY: "gemini-test-key-000000000000000",
  OPENROUTER_API_KEY: "openrouter-test-key-00000000000",
  NVIDIA_API_KEY: "nvidia-test-key-000000000000000",
};
const PRODUCTION = { ...KEYS, NODE_ENV: "production", SESSION_SECRET: SECRET, APP_URL: "https://essex.example", SITES_DATA_DIR: "/var/data/essex", MAIL_PROVIDER: "smtp", SMTP_USER: "mailer@essex.example", SMTP_PASSWORD: "abcd efgh ijkl mnop" };

describe("production settings", () => {
  it("accepts a complete setup and reports its allowed origins", () => {
    const result = loadServerEnv({ ...PRODUCTION, ALLOWED_ORIGINS: "https://shop.example, https://www.essex.example" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.env.allowedOrigins).toEqual(["https://shop.example", "https://www.essex.example"]);
  });

  it("names each missing setting, never a value", () => {
    const result = loadServerEnv({ ...PRODUCTION, APP_URL: undefined, SITES_DATA_DIR: undefined });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.problems.join("\n")).toContain("APP_URL: required in production");
      expect(result.problems.join("\n")).toContain("SITES_DATA_DIR: required in production");
    }
  });

  it("needs an absolute data folder in production, and a real https address", () => {
    expect(loadServerEnv({ ...PRODUCTION, SITES_DATA_DIR: "data/sites" }).ok).toBe(false);
    expect(loadServerEnv({ ...PRODUCTION, APP_URL: "http://essex.example" }).ok).toBe(false);
    expect(loadServerEnv({ ...PRODUCTION, SITES_DATA_DIR: "C:\\essex\\data" }).ok).toBe(true);
  });

  it("uses no localhost address in production, for the origin list or anything else", () => {
    expect(loadServerEnv({ ...PRODUCTION, APP_URL: "http://localhost:3000" }).ok).toBe(false);
    expect(loadServerEnv({ ...PRODUCTION, ALLOWED_ORIGINS: "http://localhost:3000" }).ok).toBe(false);
  });

  it("keeps development working without any of these", () => {
    expect(loadServerEnv({ ...KEYS }).ok).toBe(true);
  });
});

describe("ALLOWED_ORIGINS", () => {
  it("takes origins only, https in production, and drops duplicates", () => {
    expect(parseOrigins("https://a.example/, https://a.example", true)).toEqual({ origins: ["https://a.example"], valid: true });
    expect(parseOrigins("https://a.example, https://a.example", true)).toEqual({ origins: ["https://a.example"], valid: true });
    expect(parseOrigins("https://a.example/path", true).valid).toBe(false);
    expect(parseOrigins("http://a.example", true).valid).toBe(false);
    expect(parseOrigins("http://localhost:3000", false)).toEqual({ origins: ["http://localhost:3000"], valid: true });
    expect(parseOrigins("", true)).toEqual({ origins: [], valid: true });
  });

  it("never echoes the entry in a problem", () => {
    const result = loadServerEnv({ ...PRODUCTION, ALLOWED_ORIGINS: "https://secret-looking-host.example/with/path" });
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain("secret-looking-host");
  });
});

describe("cross-site requests", () => {
  const request = (origin: string | null, host = "essex.example") => new Request("https://essex.example/api/x", { method: "POST", headers: { ...(origin ? { origin } : {}), host } });
  const env = process.env as Record<string, string | undefined>;
  afterEach(() => {
    delete env.ALLOWED_ORIGINS;
  });

  it("allows the site itself and refuses other sites", () => {
    expect(() => assertSameOrigin(request("https://essex.example"))).not.toThrow();
    expect(() => assertSameOrigin(request("https://evil.example"))).toThrow();
  });

  it("allows the origins listed in ALLOWED_ORIGINS, and only those", () => {
    env.ALLOWED_ORIGINS = "https://shop.example";
    expect(() => assertSameOrigin(request("https://shop.example"))).not.toThrow();
    expect(() => assertSameOrigin(request("https://shop.example.evil.example"))).toThrow();
    expect(() => assertSameOrigin(request("https://other.example"))).toThrow();
  });
});

describe("/health", () => {
  it("is 200 with a valid setup, and 503 with no details otherwise", () => {
    expect(healthOf(loadServerEnv({ ...PRODUCTION }))).toEqual({ status: 200, body: { status: "ok" } });
    const broken = healthOf(loadServerEnv({ ...PRODUCTION, APP_URL: undefined }));
    expect(broken).toEqual({ status: 503, body: { status: "misconfigured" } });
    expect(JSON.stringify(broken)).not.toMatch(/APP_URL|SESSION|essex/);
  });
});
