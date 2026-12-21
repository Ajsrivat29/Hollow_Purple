/**
 * Server-side environment, validated with Zod.
 *
 * Secrets are read from process.env only here, never logged, and never given a
 * NEXT_PUBLIC_ name, so they cannot reach the browser bundle. Problems are
 * reported by variable NAME and rule only; a value is never echoed back.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { z } from "zod";

import { geminiKeyList, SPARE_GEMINI_KEY_NAMES, type SpareGeminiKeyName } from "./ai/gemini.ts";
import type { MailConfig } from "./mail/mailer.ts";

/** Blank values in .env files mean "not set". */
const blankToUndefined = (value: unknown) => (typeof value === "string" && value.trim() === "" ? undefined : value);

const secret = (min: number) =>
  z.preprocess(blankToUndefined, z.string().trim().min(min, "too short").regex(/^\S+$/, "must not contain spaces").optional());

/** Yelp is optional. A missing or invalid key leaves the link to Yelp available. */
export function getYelpApiKey(): string | undefined {
  const parsed = secret(20).safeParse(process.env.YELP_API_KEY);
  return parsed.success ? parsed.data : undefined;
}

const url = z.preprocess(blankToUndefined, z.url().optional());
const address = z.preprocess(blankToUndefined, z.email().optional());

const schema = z.object({
  GROQ_API_KEY: secret(20),
  GEMINI_API_KEY: secret(20),
  /** Optional extra Gemini keys, used in turn with the first. Limits are per Google project. */
  ...(Object.fromEntries(SPARE_GEMINI_KEY_NAMES.map((name) => [name, secret(20)])) as Record<SpareGeminiKeyName, ReturnType<typeof secret>>),
  OPENROUTER_API_KEY: secret(20),
  NVIDIA_API_KEY: secret(20),
  /** Signs owner-session cookies. Required in production. */
  SESSION_SECRET: secret(32),
  /** Optional email provider for one-time codes (Resend). */
  RESEND_API_KEY: secret(10),
  OTP_FROM_EMAIL: address,
  /** Which mailer sends one-time codes. Left blank, it is chosen from the settings below. */
  MAIL_PROVIDER: z.preprocess(blankToUndefined, z.enum(["smtp", "resend", "console"]).optional()),
  /** SMTP, for example Gmail with an app password. Host and port default to Gmail's. */
  SMTP_HOST: z.preprocess(blankToUndefined, z.string().trim().regex(/^[A-Za-z0-9.:-]+$/, "must be a host name").optional()),
  SMTP_PORT: z.preprocess(blankToUndefined, z.coerce.number().int().min(1).max(65535).optional()),
  SMTP_USER: z.preprocess(blankToUndefined, z.string().trim().regex(/^\S+$/, "must not contain spaces").optional()),
  /** Google shows app passwords in groups of four; the spaces are removed here. */
  SMTP_PASSWORD: z.preprocess(
    (v) => blankToUndefined(typeof v === "string" ? v.replace(/\s+/g, "") : v),
    z.string().min(8, "too short").optional(),
  ),
  MAIL_FROM: address,
  /** Development only: return one-time codes in the API response so tests can read them. */
  OTP_DEV_ECHO: z.preprocess(blankToUndefined, z.enum(["0", "1"]).optional()),
  /** Whether an operator must approve a claim before it can publish. Blank: yes in production, no in development. */
  CLAIM_REVIEW: z.preprocess(blankToUndefined, z.enum(["required", "off"]).optional()),
  /** "Continue with Google". Both or neither; without them only email codes are offered. */
  GOOGLE_OAUTH_CLIENT_ID: secret(10),
  GOOGLE_OAUTH_CLIENT_SECRET: secret(10),
  /** The site's public address, for example https://example.com. Required in production. Blank in development: taken from the request. */
  APP_URL: url,
  /** Other origins allowed to make cross-site requests to this site, comma separated (for example a separate front end). The site's own address is always allowed. */
  ALLOWED_ORIGINS: z.preprocess(blankToUndefined, z.string().max(2000).optional()),
  /** Port to listen on, set by most hosts. `npm start` uses it, and 3000 when it is blank. */
  PORT: z.preprocess(blankToUndefined, z.coerce.number().int().min(1).max(65535).optional()),
  /** Number of trusted reverse proxies appending to X-Forwarded-For (off Vercel). */
  TRUSTED_PROXY_HOPS: z.preprocess(blankToUndefined, z.string().trim().regex(/^(?:[0-9]|10)$/).optional()),
  /** Point sign-in at a local fake Google (tests only). */
  GOOGLE_OIDC_BASE_URL: url,
  /** Reply Radar may offer to read an owner's Gmail (read-only). Off unless "1": the Google project has to be set up for it. */
  GMAIL_ENABLED: z.preprocess(blankToUndefined, z.enum(["0", "1"]).optional()),
  /** Point the Gmail reader at a local fake (tests only). */
  GMAIL_API_BASE_URL: url,
  /** Reply Radar's morning run: on in production, off elsewhere, unless set here. */
  RADAR_MORNING: z.preprocess(blankToUndefined, z.enum(["on", "off"]).optional()),
  /**
   * Where site records, HTML, uploads and analytics are stored, as JSON files. Defaults to ./data/sites.
   * Required in production, as an absolute path on storage that survives a redeploy.
   */
  SITES_DATA_DIR: z.preprocess(blankToUndefined, z.string().trim().min(1).optional()),
  /** Point the AI clients at a local fake provider (tests only). */
  GROQ_BASE_URL: url,
  GEMINI_BASE_URL: url,
  OPENROUTER_BASE_URL: url,
  NVIDIA_BASE_URL: url,
  NODE_ENV: z.string().optional(),
});

export interface GoogleSettings {
  clientId: string;
  clientSecret: string;
  appUrl: string | undefined;
  /** Tests only. */
  oidcBaseUrl: string | undefined;
}

export interface ServerEnv {
  groqKey: string | undefined;
  geminiKey: string | undefined;
  /** The other Gemini keys, if any. */
  geminiSpareKeys: string[];
  openrouterKey: string | undefined;
  nvidiaKey: string | undefined;
  sessionSecret: string | undefined;
  resendKey: string | undefined;
  otpFromEmail: string | undefined;
  otpDevEcho: boolean;
  /** How to send email, or null when no provider is set up (possible only in production). */
  mail: MailConfig | null;
  /** True when claims need an operator's approval before they can publish or post promotions. */
  claimReview: boolean;
  /** Null when "Continue with Google" isn't set up. */
  google: GoogleSettings | null;
  sitesDataDir: string | undefined;
  /** Extra origins allowed for cross-site requests, normalized (scheme, host and port only). */
  allowedOrigins: string[];
  /** True when owners may connect Gmail. Needs the Google sign-in settings too. */
  gmail: boolean;
  /** Tests only. */
  gmailBaseUrl: string | undefined;
  radarMorning: boolean;
  groqBaseUrl: string | undefined;
  geminiBaseUrl: string | undefined;
  openrouterBaseUrl: string | undefined;
  nvidiaBaseUrl: string | undefined;
  production: boolean;
}

export type EnvResult = { ok: true; env: ServerEnv } | { ok: false; problems: string[] };

const isLocalHost = (value: string) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/.test(value);

/**
 * A comma-separated list of origins such as "https://example.com". Each must be
 * an origin alone (no path or query), https, or localhost outside production.
 * `valid` is false if any entry isn't; the entries themselves are never reported.
 */
export function parseOrigins(value: string | undefined, production: boolean): { origins: string[]; valid: boolean } {
  const origins: string[] = [];
  let valid = true;
  for (const entry of (value ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
    try {
      const parsed = new URL(entry);
      const plain = entry.replace(/\/+$/, "") === parsed.origin;
      const secure = parsed.protocol === "https:" || (!production && isLocalHost(entry));
      if (plain && secure) {
        origins.push(parsed.origin);
        continue;
      }
    } catch {
      // Not a URL: refused below, without echoing it.
    }
    valid = false;
  }
  return { origins: [...new Set(origins)], valid };
}

export function loadServerEnv(source: Record<string, string | undefined> = process.env): EnvResult {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    // Names and rules only: never the values.
    return {
      ok: false,
      problems: parsed.error.issues.map((i) => `${i.path.join(".") || "(env)"}: ${i.message}`),
    };
  }
  const v = parsed.data;
  const production = v.NODE_ENV === "production";
  const problems: string[] = [];

  for (const [name, value] of [["GROQ_BASE_URL", v.GROQ_BASE_URL], ["GEMINI_BASE_URL", v.GEMINI_BASE_URL], ["OPENROUTER_BASE_URL", v.OPENROUTER_BASE_URL], ["NVIDIA_BASE_URL", v.NVIDIA_BASE_URL]] as const) {
    if (value && !(value.startsWith("https://") || (!production && isLocalHost(value)))) {
      problems.push(`${name}: must be https, or localhost outside production`);
    }
  }
  if (production && v.OTP_DEV_ECHO === "1") problems.push("OTP_DEV_ECHO: must not be enabled in production");
  if (source.DATA_STORE === "database" && !(source.DATABASE_URL?.trim() || source.POSTGRES_URL?.trim())) {
    problems.push("DATABASE_URL: required with DATA_STORE=database");
  }
  if (production && !v.SESSION_SECRET) problems.push("SESSION_SECRET: required in production");
  if (production && !v.APP_URL) problems.push("APP_URL: required in production, for example https://example.com");
  if (production && !v.SITES_DATA_DIR) problems.push("SITES_DATA_DIR: required in production, an absolute path on storage that survives a redeploy");
  if (production && v.SITES_DATA_DIR && !/^(\/|[A-Za-z]:[\\/])/.test(v.SITES_DATA_DIR)) problems.push("SITES_DATA_DIR: must be an absolute path in production");
  const origins = parseOrigins(v.ALLOWED_ORIGINS, production);
  if (!origins.valid) problems.push("ALLOWED_ORIGINS: each entry must be an origin such as https://example.com, with no path");

  const smtpFrom = v.MAIL_FROM ?? (v.SMTP_USER?.includes("@") ? v.SMTP_USER : undefined);
  const smtp: MailConfig | null =
    v.SMTP_USER && v.SMTP_PASSWORD && smtpFrom
      ? { provider: "smtp", host: v.SMTP_HOST ?? "smtp.gmail.com", port: v.SMTP_PORT ?? 465, user: v.SMTP_USER, password: v.SMTP_PASSWORD, from: smtpFrom }
      : null;
  const resendFrom = v.MAIL_FROM ?? v.OTP_FROM_EMAIL;
  const resend: MailConfig | null = v.RESEND_API_KEY && resendFrom ? { provider: "resend", apiKey: v.RESEND_API_KEY, from: resendFrom } : null;
  let mail: MailConfig | null = smtp ?? resend ?? (production ? null : { provider: "console" });
  if (v.MAIL_PROVIDER === "smtp") {
    mail = smtp;
    if (!smtp) problems.push("MAIL_PROVIDER: smtp needs SMTP_USER and SMTP_PASSWORD (and MAIL_FROM if SMTP_USER is not an email address)");
  } else if (v.MAIL_PROVIDER === "resend") {
    mail = resend;
    if (!resend) problems.push("MAIL_PROVIDER: resend needs RESEND_API_KEY and OTP_FROM_EMAIL");
  } else if (v.MAIL_PROVIDER === "console") {
    mail = { provider: "console" };
    if (production) problems.push("MAIL_PROVIDER: console must not be used in production");
  }
  if (Boolean(v.GOOGLE_OAUTH_CLIENT_ID) !== Boolean(v.GOOGLE_OAUTH_CLIENT_SECRET)) {
    problems.push("GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET: set both, or neither");
  }
  const google: GoogleSettings | null =
    v.GOOGLE_OAUTH_CLIENT_ID && v.GOOGLE_OAUTH_CLIENT_SECRET
      ? {
          clientId: v.GOOGLE_OAUTH_CLIENT_ID,
          clientSecret: v.GOOGLE_OAUTH_CLIENT_SECRET,
          appUrl: v.APP_URL?.replace(/\/+$/, ""),
          oidcBaseUrl: v.GOOGLE_OIDC_BASE_URL?.replace(/\/+$/, ""),
        }
      : null;
  if (v.GOOGLE_OIDC_BASE_URL && (production || !isLocalHost(v.GOOGLE_OIDC_BASE_URL))) {
    problems.push("GOOGLE_OIDC_BASE_URL: tests only, localhost outside production");
  }
  if (v.APP_URL && !(v.APP_URL.startsWith("https://") || (!production && isLocalHost(v.APP_URL)))) problems.push("APP_URL: must be https (localhost only in development)");
  if (v.GMAIL_ENABLED === "1" && !google) problems.push("GMAIL_ENABLED: needs GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET");
  if (v.GMAIL_API_BASE_URL && (production || !isLocalHost(v.GMAIL_API_BASE_URL))) problems.push("GMAIL_API_BASE_URL: tests only, localhost outside production");
  if (problems.length) return { ok: false, problems };

  const [geminiKey, ...geminiSpareKeys] = geminiKeyList(v);

  return {
    ok: true,
    env: {
      groqKey: v.GROQ_API_KEY,
      geminiKey,
      geminiSpareKeys,
      openrouterKey: v.OPENROUTER_API_KEY,
      nvidiaKey: v.NVIDIA_API_KEY,
      sessionSecret: v.SESSION_SECRET,
      resendKey: v.RESEND_API_KEY,
      otpFromEmail: v.OTP_FROM_EMAIL,
      otpDevEcho: v.OTP_DEV_ECHO === "1",
      mail,
      claimReview: v.CLAIM_REVIEW ? v.CLAIM_REVIEW === "required" : production,
      google,
      sitesDataDir: v.SITES_DATA_DIR,
      allowedOrigins: origins.origins,
      gmail: v.GMAIL_ENABLED === "1" && google !== null,
      gmailBaseUrl: v.GMAIL_API_BASE_URL?.replace(/\/+$/, ""),
      radarMorning: v.RADAR_MORNING ? v.RADAR_MORNING === "on" : production,
      groqBaseUrl: v.GROQ_BASE_URL?.replace(/\/+$/, ""),
      geminiBaseUrl: v.GEMINI_BASE_URL?.replace(/\/+$/, ""),
      openrouterBaseUrl: v.OPENROUTER_BASE_URL?.replace(/\/+$/, ""),
      nvidiaBaseUrl: v.NVIDIA_BASE_URL?.replace(/\/+$/, ""),
      production,
    },
  };
}

export class EnvError extends Error {
  problems: string[];
  constructor(problems: string[]) {
    super(`Invalid environment: ${problems.join("; ")}`);
    this.name = "EnvError";
    this.problems = problems;
  }
}

let cached: ServerEnv | null = null;

/** Validated environment, parsed once. Throws EnvError listing variable names only. */
export function getServerEnv(): ServerEnv {
  if (cached) return cached;
  const result = loadServerEnv();
  if (!result.ok) throw new EnvError(result.problems);
  cached = result.env;
  return cached;
}

/** For tests. */
export function resetServerEnvCache() {
  cached = null;
}

/** Replaces any secret value found in `text`, so errors and logs can never leak a key. */
export function redactSecrets(text: string, env: ServerEnv): string {
  let out = text;
  const smtpPassword = env.mail?.provider === "smtp" ? env.mail.password : undefined;
  const toolKeys = [getYelpApiKey(), process.env.GEMINI_OFFER_FREE_API_KEY?.trim()];
  for (const secretValue of [env.groqKey, env.geminiKey, ...env.geminiSpareKeys, env.openrouterKey, env.nvidiaKey, env.sessionSecret, env.resendKey, smtpPassword, env.google?.clientSecret, ...toolKeys]) {
    if (secretValue) out = out.split(secretValue).join("[redacted]");
  }
  return out;
}

/** True when at least one AI provider has a key. */
export const hasAiKey = (env: ServerEnv) => Boolean(env.geminiKey || env.groqKey || env.openrouterKey || env.nvidiaKey);

export function aiKeysOf(env: ServerEnv) {
  return {
    gemini: env.geminiKey,
    geminiSpares: env.geminiSpareKeys,
    groq: env.groqKey,
    geminiBaseUrl: env.geminiBaseUrl,
    groqBaseUrl: env.groqBaseUrl,
    openrouter: env.openrouterKey,
    nvidia: env.nvidiaKey,
    openrouterBaseUrl: env.openrouterBaseUrl,
    nvidiaBaseUrl: env.nvidiaBaseUrl,
  };
}
