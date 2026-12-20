/**
 * "Continue with Google": OpenID Connect, authorization code flow with PKCE,
 * state and nonce. The browser only carries Google's one-time code back; the
 * server swaps it for an ID token and believes nothing until the token's
 * signature, issuer, audience, expiry, nonce and verified email all check out.
 *
 * Node's own crypto does the verifying, so there is no extra dependency.
 */
import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify as verifySignature, type JsonWebKey } from "node:crypto";

import { z } from "zod";

import type { GoogleSettings } from "../env.ts";

export const FLOW_COOKIE = "el_google_flow";
export const CALLBACK_PATH = "/api/auth/google/callback";
/** How long someone may take on Google's own screens. */
export const FLOW_TTL_SECONDS = 10 * 60;
const CLOCK_SKEW_SECONDS = 60;
const KEYS_FRESH_MS = 60 * 60 * 1000;
const KEYS_REFETCH_GAP_MS = 60 * 1000;

export type GoogleFailure = "bad_flow" | "exchange_failed" | "bad_token" | "bad_signature" | "wrong_issuer" | "wrong_audience" | "expired" | "bad_nonce" | "unverified_email";

/** Why a Google sign-in was refused. The reason is for the log; it never holds a token. */
export class GoogleSignInError extends Error {
  reason: GoogleFailure;
  constructor(reason: GoogleFailure) {
    super(`Google sign-in refused: ${reason}`);
    this.name = "GoogleSignInError";
    this.reason = reason;
  }
}

export interface GoogleIdentity {
  /** Google's permanent id for the account. */
  sub: string;
  email: string;
  name: string | null;
  /**
   * True when Google itself runs the mailbox (a Gmail or Workspace address), so
   * "verified" means the person holds it now. For other addresses Google only
   * checked once, and Google advises confirming them another way.
   */
  authoritative: boolean;
}

/** What has to survive the round trip to Google, kept in a signed cookie in this browser. */
export interface Flow {
  state: string;
  nonce: string;
  verifier: string;
}

const flowSchema = z.object({ state: z.string(), nonce: z.string(), verifier: z.string(), exp: z.number() });
const token = () => randomBytes(32).toString("base64url");
const mac = (payload: string, secret: string) => createHmac("sha256", secret).update(`google-flow:${payload}`).digest("base64url");
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export const newFlow = (): Flow => ({ state: token(), nonce: token(), verifier: token() });

export function sealFlow(flow: Flow, secret: string, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ ...flow, exp: now + FLOW_TTL_SECONDS * 1000 })).toString("base64url");
  return `${payload}.${mac(payload, secret)}`;
}

/** The attempt in this cookie, or null if the cookie isn't ours or has run out. */
export function reopenFlow(cookie: string | undefined, secret: string, now = Date.now()): Flow | null {
  const [payload, signature] = (cookie ?? "").split(".");
  if (!payload || !signature || !same(signature, mac(payload, secret))) return null;
  const parsed = flowSchema.safeParse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
  if (!parsed.success || parsed.data.exp <= now) return null;
  const { state, nonce, verifier } = parsed.data;
  return { state, nonce, verifier };
}

/** The flow this browser started, if the cookie is ours, unexpired, and its state matches Google's answer. */
export function openFlow(cookie: string | undefined, state: string | null, secret: string, now = Date.now()): Flow {
  const flow = reopenFlow(cookie, secret, now);
  if (!flow || !state || !same(flow.state, state)) throw new GoogleSignInError("bad_flow");
  return flow;
}

function attemptCookie(name: string, value: string, production: boolean, maxAge: number): string {
  const attrs = [`${name}=${value}`, "Path=/api/auth/google", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAge}`];
  if (production) attrs.push("Secure");
  return attrs.join("; ");
}

export const flowCookie = (value: string, production: boolean, maxAge = FLOW_TTL_SECONDS) => attemptCookie(FLOW_COOKIE, value, production, maxAge);

/* ── One Tap: there is no redirect, so only the nonce has to be remembered ── */

export const TAP_COOKIE = "el_google_tap";
/** How long a page may sit open before its card stops working. */
export const TAP_TTL_SECONDS = 60 * 60;
const tapMac = (payload: string, secret: string) => createHmac("sha256", secret).update(`google-tap:${payload}`).digest("base64url");

export const newNonce = () => token();

export function sealTapNonce(nonce: string, secret: string, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ nonce, exp: now + TAP_TTL_SECONDS * 1000 })).toString("base64url");
  return `${payload}.${tapMac(payload, secret)}`;
}

/** The nonce this browser was given, if the cookie is ours and unexpired. */
export function openTapNonce(cookie: string | undefined, secret: string, now = Date.now()): string | null {
  const [payload, signature] = (cookie ?? "").split(".");
  if (!payload || !signature || !same(signature, tapMac(payload, secret))) return null;
  const parsed = z.object({ nonce: z.string(), exp: z.number() }).safeParse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
  return parsed.success && parsed.data.exp > now ? parsed.data.nonce : null;
}

export const tapCookie = (value: string, production: boolean, maxAge = TAP_TTL_SECONDS) => attemptCookie(TAP_COOKIE, value, production, maxAge);

function endpoints(base: string | undefined) {
  if (base) return { authorize: `${base}/authorize`, token: `${base}/token`, keys: `${base}/certs`, issuers: [base] };
  return {
    authorize: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
    keys: "https://www.googleapis.com/oauth2/v3/certs",
    issuers: ["https://accounts.google.com", "accounts.google.com"],
  };
}

const claimsSchema = z.object({
  iss: z.string(),
  aud: z.union([z.string(), z.array(z.string())]),
  azp: z.string().optional(),
  sub: z.string().min(1).max(255),
  exp: z.number(),
  iat: z.number(),
  nonce: z.string().optional(),
  email: z.string().optional(),
  email_verified: z.unknown().optional(),
  hd: z.string().optional(),
  name: z.string().optional(),
});

const decode = (part: string): unknown => {
  try {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  } catch {
    throw new GoogleSignInError("bad_token");
  }
};

const RETRY_AFTER_MS = 400;

/** One more go when Google couldn't be reached or had a fault of its own. Never after it has said no. */
async function reach(fetchImpl: typeof fetch, url: string, init: RequestInit = {}): Promise<Response | null> {
  const once = () => fetchImpl(url, { ...init, signal: AbortSignal.timeout(8_000) }).catch(() => null);
  const first = await once();
  if (first && first.status < 500) return first;
  await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS));
  return once();
}

/** Google's short name for what it refused ("invalid_client", say), for the log. Nothing else of its answer is kept. */
async function refusal(res: Response | null): Promise<string> {
  if (!res) return "unreachable";
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" && /^[a-z_]{1,40}$/.test(body.error) ? body.error : "unknown";
}

export function createGoogleClient(settings: GoogleSettings, opts: { fetchImpl?: typeof fetch; now?: () => number } = {}) {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now;
  const at = endpoints(settings.oidcBaseUrl);
  let keys = new Map<string, JsonWebKey>();
  let fetchedAt = 0;

  async function keyFor(kid: string): Promise<JsonWebKey> {
    const age = now() - fetchedAt;
    // Google rotates its keys, so an unknown one is worth one fresh look, but not on every request.
    if (age > KEYS_FRESH_MS || (!keys.has(kid) && age > KEYS_REFETCH_GAP_MS)) {
      const res = await reach(fetchImpl, at.keys);
      const body = res?.ok ? ((await res.json().catch(() => null)) as { keys?: (JsonWebKey & { kid?: string })[] } | null) : null;
      if (body?.keys) {
        keys = new Map(body.keys.filter((k) => k.kid && k.kty === "RSA").map((k) => [k.kid!, k]));
        fetchedAt = now();
      }
    }
    const key = keys.get(kid);
    if (!key) throw new GoogleSignInError("bad_signature");
    return key;
  }

  /** The only way an email gets in: out of a token that passes every check. */
  async function verifyIdToken(idToken: string, nonce: string): Promise<GoogleIdentity> {
    const parts = idToken.split(".");
    if (parts.length !== 3) throw new GoogleSignInError("bad_token");
    const header = decode(parts[0]) as { alg?: unknown; kid?: unknown };
    // The algorithm is fixed here, never chosen by the token.
    if (header?.alg !== "RS256" || typeof header.kid !== "string") throw new GoogleSignInError("bad_signature");
    const key = createPublicKey({ key: await keyFor(header.kid), format: "jwk" });
    if (!verifySignature("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], "base64url"))) {
      throw new GoogleSignInError("bad_signature");
    }
    const parsed = claimsSchema.safeParse(decode(parts[1]));
    if (!parsed.success) throw new GoogleSignInError("bad_token");
    const c = parsed.data;
    const seconds = now() / 1000;
    if (!at.issuers.includes(c.iss)) throw new GoogleSignInError("wrong_issuer");
    const audiences = Array.isArray(c.aud) ? c.aud : [c.aud];
    if (!audiences.includes(settings.clientId) || (c.azp !== undefined && c.azp !== settings.clientId) || (audiences.length > 1 && !c.azp)) {
      throw new GoogleSignInError("wrong_audience");
    }
    if (c.exp <= seconds - CLOCK_SKEW_SECONDS || c.iat > seconds + 5 * CLOCK_SKEW_SECONDS) throw new GoogleSignInError("expired");
    if (!c.nonce || !same(c.nonce, nonce)) throw new GoogleSignInError("bad_nonce");
    if (c.email_verified !== true || !c.email) throw new GoogleSignInError("unverified_email");
    const email = c.email.trim().toLowerCase();
    return {
      sub: c.sub,
      email,
      name: c.name?.replace(/[\p{C}]/gu, "").trim().slice(0, 80) || null,
      authoritative: email.endsWith("@gmail.com") || Boolean(c.hd),
    };
  }

  return {
    clientId: settings.clientId,
    /** Google's browser script, which draws the One Tap card. */
    oneTapScript: settings.oidcBaseUrl ? `${settings.oidcBaseUrl}/gsi/client` : "https://accounts.google.com/gsi/client",

    authorizeUrl(flow: Flow, redirectUri: string): string {
      const url = new URL(at.authorize);
      url.search = new URLSearchParams({
        client_id: settings.clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: "openid email profile",
        state: flow.state,
        nonce: flow.nonce,
        code_challenge: createHash("sha256").update(flow.verifier).digest("base64url"),
        code_challenge_method: "S256",
        prompt: "select_account",
      }).toString();
      return url.toString();
    },

    /** Swaps Google's one-time code for an ID token and checks it. */
    async signIn(code: string, flow: Flow, redirectUri: string): Promise<GoogleIdentity> {
      const res = await reach(fetchImpl, at.token, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          client_id: settings.clientId,
          client_secret: settings.clientSecret,
          redirect_uri: redirectUri,
          code_verifier: flow.verifier,
        }).toString(),
      });
      const body = res?.ok ? ((await res.json().catch(() => null)) as { id_token?: unknown } | null) : null;
      if (typeof body?.id_token !== "string") {
        console.warn(`[auth] event=google_exchange status=${res?.status ?? 0} error=${res?.ok ? "no_id_token" : await refusal(res)}`);
        throw new GoogleSignInError("exchange_failed");
      }
      return verifyIdToken(body.id_token, flow.nonce);
    },

    verifyIdToken,
  };
}

export type GoogleClient = ReturnType<typeof createGoogleClient>;
