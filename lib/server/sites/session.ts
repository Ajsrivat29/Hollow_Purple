/**
 * Owner sessions: a signed, httpOnly cookie that lists the businesses this
 * browser has verified, each with its own expiry. Only a verified owner can
 * edit, publish or take down a business's site.
 *
 * The cookie is "<payload>.<signature>" with an HMAC-SHA256 signature. It is
 * not encrypted (it holds only business ids and expiry times) but it cannot be
 * forged or altered without SESSION_SECRET.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const OWNER_COOKIE = "el_owner";
/** How long a verification lasts. */
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const MAX_BUSINESSES = 12;

export interface OwnerSession {
  v: 1;
  /** businessId → expiry (seconds since epoch). */
  owns: Record<string, number>;
  /** businessId → short fingerprint of the contact that claimed it, checked against the current record. */
  who?: Record<string, string>;
}

export const claimantTag = (contactHash: string) => contactHash.slice(0, 16);

export const emptySession = (): OwnerSession => ({ v: 1, owns: {} });

const b64 = (data: string | Buffer) => Buffer.from(data).toString("base64url");

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function encodeSession(session: OwnerSession, secret: string): string {
  const payload = b64(JSON.stringify(session));
  return `${payload}.${sign(payload, secret)}`;
}

/** Returns the session, or an empty one if the cookie is missing, altered, or malformed. */
export function decodeSession(token: string | undefined | null, secret: string): OwnerSession {
  if (!token) return emptySession();
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined) return emptySession();
  const expected = Buffer.from(sign(payload, secret));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return emptySession();
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as OwnerSession;
    if (parsed?.v !== 1 || typeof parsed.owns !== "object" || parsed.owns === null) return emptySession();
    const owns: Record<string, number> = {};
    const who: Record<string, string> = {};
    for (const [id, exp] of Object.entries(parsed.owns)) {
      if (typeof exp !== "number") continue;
      owns[id] = exp;
      const tag = parsed.who?.[id];
      if (typeof tag === "string") who[id] = tag;
    }
    return { v: 1, owns, who };
  } catch {
    return emptySession();
  }
}

export function ownsBusiness(session: OwnerSession, businessId: string, nowSeconds: number): boolean {
  const exp = session.owns[businessId];
  return typeof exp === "number" && exp > nowSeconds;
}

export function grantBusiness(session: OwnerSession, businessId: string, nowSeconds: number, contactHash?: string): OwnerSession {
  const owns: Record<string, number> = {};
  for (const [id, exp] of Object.entries(session.owns)) if (exp > nowSeconds && id !== businessId) owns[id] = exp;
  owns[businessId] = nowSeconds + SESSION_TTL_SECONDS;
  // Keep the cookie small: drop the soonest-to-expire entries.
  const kept = Object.entries(owns).sort((a, b) => b[1] - a[1]).slice(0, MAX_BUSINESSES);
  const tags: Record<string, string | undefined> = { ...session.who, ...(contactHash ? { [businessId]: claimantTag(contactHash) } : {}) };
  const who: Record<string, string> = {};
  for (const [id] of kept) if (tags[id]) who[id] = tags[id];
  return { v: 1, owns: Object.fromEntries(kept), who };
}

export function revokeBusiness(session: OwnerSession, businessId: string): OwnerSession {
  const owns = { ...session.owns };
  const who = { ...session.who };
  delete owns[businessId];
  delete who[businessId];
  return { v: 1, owns, who };
}

export function readCookie(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return rest.join("=");
  }
  return undefined;
}

export function cookieHeader(session: OwnerSession, secret: string, production: boolean): string {
  const attrs = [`${OWNER_COOKIE}=${encodeSession(session, secret)}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${SESSION_TTL_SECONDS}`];
  if (production) attrs.push("Secure");
  return attrs.join("; ");
}

let devSecret: string | undefined;

/** Reads the development secret kept in `dir`, making it on first use. Null if the folder can't be written. */
function storedDevSecret(dir: string): string | null {
  const file = path.join(dir, ".dev-secret");
  const read = () => {
    try {
      const text = readFileSync(file, "utf8").trim();
      return text.length >= 32 ? text : null;
    } catch {
      return null;
    }
  };
  const existing = read();
  if (existing) return existing;
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" });
  } catch {
    // Another process made it first, or the disk is read-only.
  }
  return read();
}

/**
 * The signing secret. In production SESSION_SECRET is required (checked at
 * startup). In development one is made and kept in `devDir`, because registered
 * owner emails are stored only as HMACs under it and must still match after a
 * restart. Without a writable folder it lasts as long as the process.
 */
export function resolveSecret(configured: string | undefined, production: boolean, devDir?: string): string {
  if (configured) return configured;
  if (production) throw new Error("SESSION_SECRET is required in production");
  const stored = devDir ? storedDevSecret(devDir) : null;
  if (stored) return stored;
  devSecret ??= randomBytes(32).toString("hex");
  return devSecret;
}
