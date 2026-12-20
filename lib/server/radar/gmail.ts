/**
 * Reading one owner's Gmail, read-only.
 *
 * A separate consent from signing in: the only permission asked for is
 * gmail.readonly, the narrowest one that includes what a message says. It can't
 * send, change or delete anything. The owner agrees per business, from their
 * own dashboard, and can disconnect, which revokes the grant at Google.
 *
 * Plain fetch with Google's endpoints; a local stand-in replaces them in tests.
 * Nothing here logs a token, an address or a message.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { z } from "zod";

import { MESSAGE_MAX_CHARS } from "../../radar/types.ts";
import type { GoogleSettings } from "../env.ts";
import { cleanBody, cleanLine } from "./input.ts";

export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
export const GMAIL_FLOW_COOKIE = "el_gmail_flow";
export const GMAIL_CALLBACK_PATH = "/api/radar/gmail/callback";
const FLOW_TTL_SECONDS = 10 * 60;
/** Recent inbox mail only; Google's promotions and social tabs aren't customers. */
const SEARCH = "in:inbox newer_than:7d -category:promotions -category:social -from:me";
const AUTOMATED = /^(?:no-?reply|do-?not-?reply|notifications?|mailer-daemon|postmaster|bounces?)[+@.-]/i;

export class GmailError extends Error {
  /** True when Google says this permission is gone for good. */
  revoked: boolean;
  constructor(step: string, revoked = false) {
    super(`Gmail ${step} failed`);
    this.name = "GmailError";
    this.revoked = revoked;
  }
}

export interface GmailMessage {
  id: string;
  threadId: string;
  from: { name: string | null; email: string };
  subject: string | null;
  body: string;
  receivedAt: number;
}

/** What has to survive the trip to Google, in a signed cookie in this browser. */
export interface GmailFlow {
  state: string;
  verifier: string;
  businessId: string;
  /** Fingerprint of the owner who started it. */
  owner: string;
  aiAllowed: boolean;
}

const flowSchema = z.object({ state: z.string(), verifier: z.string(), businessId: z.string(), owner: z.string(), aiAllowed: z.boolean(), exp: z.number() });
const mac = (payload: string, secret: string) => createHmac("sha256", secret).update(`gmail-flow:${payload}`).digest("base64url");
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export const newGmailFlow = (who: Pick<GmailFlow, "businessId" | "owner" | "aiAllowed">): GmailFlow => ({
  ...who,
  state: randomBytes(32).toString("base64url"),
  verifier: randomBytes(32).toString("base64url"),
});

export function sealGmailFlow(flow: GmailFlow, secret: string, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ ...flow, exp: now + FLOW_TTL_SECONDS * 1000 })).toString("base64url");
  return `${payload}.${mac(payload, secret)}`;
}

/** Null unless the cookie is ours, unexpired, and Google's answer carries the same state. */
export function openGmailFlow(cookie: string | undefined, state: string | null, secret: string, now = Date.now()): GmailFlow | null {
  const [payload, signature] = (cookie ?? "").split(".");
  if (!payload || !signature || !state || !same(signature, mac(payload, secret))) return null;
  const parsed = flowSchema.safeParse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
  if (!parsed.success || parsed.data.exp <= now || !same(parsed.data.state, state)) return null;
  return parsed.data;
}

export function gmailFlowCookie(value: string, production: boolean, maxAge = FLOW_TTL_SECONDS): string {
  const attrs = [`${GMAIL_FLOW_COOKIE}=${value}`, "Path=/api/radar/gmail", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAge}`];
  if (production) attrs.push("Secure");
  return attrs.join("; ");
}

const tokenReply = z.object({ access_token: z.string().min(1), refresh_token: z.string().optional(), scope: z.string().optional() });
const listReply = z.object({ messages: z.array(z.object({ id: z.string(), threadId: z.string() })).optional() });
const headerList = z.array(z.object({ name: z.string(), value: z.string() })).optional();
interface Part {
  mimeType?: string | undefined;
  headers?: { name: string; value: string }[] | undefined;
  body?: { data?: string | undefined } | undefined;
  parts?: Part[] | undefined;
}
const part: z.ZodType<Part> = z.lazy(() =>
  z.object({ mimeType: z.string().optional(), headers: headerList, body: z.object({ data: z.string().optional() }).optional(), parts: z.array(part).optional() }),
);
const messageReply = z.object({ id: z.string(), threadId: z.string(), internalDate: z.string(), snippet: z.string().optional(), payload: part });
const threadReply = z.object({ messages: z.array(z.object({ internalDate: z.string(), labelIds: z.array(z.string()).optional() })).optional() });

const text = (data: string) => Buffer.from(data, "base64url").toString("utf8");

function findPart(at: Part, type: string, depth = 0): string | null {
  if (at.mimeType === type && at.body?.data) return text(at.body.data);
  if (depth > 6) return null;
  for (const child of at.parts ?? []) {
    const found = findPart(child, type, depth + 1);
    if (found !== null) return found;
  }
  return null;
}

const stripTags = (html: string) =>
  html
    .replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(?:br|\/p|\/div|\/li)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"');

/** What the sender wrote this time, without the earlier mail quoted beneath it. */
function ownWords(body: string): string {
  const cut = body.search(/^(?:On .{0,200}wrote:|-{2,}\s*Original Message\s*-{2,}|From: .+)\s*$/m);
  return (cut > 0 ? body.slice(0, cut) : body)
    .split("\n")
    .filter((line) => !line.startsWith(">"))
    .join("\n");
}

export function parseFrom(header: string): { name: string | null; email: string } | null {
  const angled = /^\s*"?([^"<]*)"?\s*<([^<>\s]+)>\s*$/.exec(header);
  const email = (angled ? angled[2] : header.trim()).toLowerCase();
  if (!z.email().max(120).safeParse(email).success) return null;
  return { name: cleanLine(angled?.[1] ?? "", 80), email };
}

export function createGmailClient(settings: GoogleSettings, opts: { baseUrl?: string | undefined; fetchImpl?: typeof fetch } = {}) {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const base = opts.baseUrl;
  const at = base
    ? { authorize: `${base}/authorize`, token: `${base}/token`, revoke: `${base}/revoke`, api: `${base}/gmail/v1/users/me` }
    : {
        authorize: "https://accounts.google.com/o/oauth2/v2/auth",
        token: "https://oauth2.googleapis.com/token",
        revoke: "https://oauth2.googleapis.com/revoke",
        api: "https://gmail.googleapis.com/gmail/v1/users/me",
      };

  async function form(url: string, fields: Record<string, string>): Promise<{ ok: boolean; body: unknown }> {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields).toString(),
      signal: AbortSignal.timeout(8_000),
    }).catch(() => null);
    return { ok: res?.ok ?? false, body: res ? await res.json().catch(() => null) : null };
  }

  async function read<T>(path: string, accessToken: string, schema: z.ZodType<T>, step: string): Promise<T> {
    const res = await fetchImpl(`${at.api}${path}`, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(8_000) }).catch(() => null);
    const parsed = res?.ok ? schema.safeParse(await res.json().catch(() => null)) : null;
    if (!parsed?.success) throw new GmailError(step);
    return parsed.data;
  }

  return {
    authorizeUrl(flow: GmailFlow, redirectUri: string, loginHint: string): string {
      const url = new URL(at.authorize);
      url.search = new URLSearchParams({
        client_id: settings.clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: GMAIL_SCOPE,
        // A refresh token, so the morning run can read without the owner there.
        access_type: "offline",
        // Always ask: consent is given each time it is connected, never assumed from before.
        prompt: "consent",
        include_granted_scopes: "false",
        login_hint: loginHint,
        state: flow.state,
        code_challenge: createHash("sha256").update(flow.verifier).digest("base64url"),
        code_challenge_method: "S256",
      }).toString();
      return url.toString();
    },

    async exchange(code: string, flow: GmailFlow, redirectUri: string): Promise<{ refreshToken: string | null; accessToken: string; scopes: string[] }> {
      const res = await form(at.token, {
        grant_type: "authorization_code",
        code,
        client_id: settings.clientId,
        client_secret: settings.clientSecret,
        redirect_uri: redirectUri,
        code_verifier: flow.verifier,
      });
      const parsed = res.ok ? tokenReply.safeParse(res.body) : null;
      if (!parsed?.success) throw new GmailError("exchange");
      return { refreshToken: parsed.data.refresh_token ?? null, accessToken: parsed.data.access_token, scopes: (parsed.data.scope ?? "").split(" ").filter(Boolean) };
    },

    async accessToken(refreshToken: string): Promise<string> {
      const res = await form(at.token, { grant_type: "refresh_token", refresh_token: refreshToken, client_id: settings.clientId, client_secret: settings.clientSecret });
      const parsed = res.ok ? tokenReply.safeParse(res.body) : null;
      if (parsed?.success) return parsed.data.access_token;
      throw new GmailError("refresh", (res.body as { error?: unknown } | null)?.error === "invalid_grant");
    },

    /** True once Google has dropped the permission. */
    async revoke(token: string): Promise<boolean> {
      return (await form(at.revoke, { token })).ok;
    },

    async address(accessToken: string): Promise<string> {
      return (await read("/profile", accessToken, z.object({ emailAddress: z.email() }), "profile")).emailAddress.toLowerCase();
    },

    async recent(accessToken: string, max = 25): Promise<{ id: string; threadId: string }[]> {
      const query = new URLSearchParams({ q: SEARCH, maxResults: String(max) });
      return (await read(`/messages?${query}`, accessToken, listReply, "list")).messages ?? [];
    },

    /** Null for mail that isn't from a person who can be answered. */
    async message(accessToken: string, id: string): Promise<GmailMessage | null> {
      const m = await read(`/messages/${encodeURIComponent(id)}?format=full`, accessToken, messageReply, "message");
      const header = (name: string) => m.payload.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? "";
      const from = parseFrom(header("from"));
      if (!from || AUTOMATED.test(from.email)) return null;
      const plain = findPart(m.payload, "text/plain");
      const html = plain === null ? findPart(m.payload, "text/html") : null;
      const body = cleanBody(ownWords((plain ?? (html !== null ? stripTags(html) : (m.snippet ?? ""))).replace(/\r\n?/g, "\n"))).slice(0, MESSAGE_MAX_CHARS);
      if (!body) return null;
      return { id: m.id, threadId: m.threadId, from, subject: cleanLine(header("subject"), 160), body, receivedAt: Number(m.internalDate) || Date.now() };
    },

    /** When the owner answered this thread from Gmail itself, if they did. */
    async repliedAt(accessToken: string, threadId: string, after: number): Promise<number | null> {
      const thread = await read(`/threads/${encodeURIComponent(threadId)}?format=minimal`, accessToken, threadReply, "thread");
      const sent = (thread.messages ?? []).filter((m) => m.labelIds?.includes("SENT") && Number(m.internalDate) > after).map((m) => Number(m.internalDate));
      return sent.length ? Math.min(...sent) : null;
    },
  };
}

export type GmailClient = ReturnType<typeof createGmailClient>;
