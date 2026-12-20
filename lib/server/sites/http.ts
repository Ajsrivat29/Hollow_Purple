/**
 * Small HTTP helpers for the /api/sites routes: size-limited JSON bodies,
 * same-origin checks, and one place that turns errors into responses.
 * Not marked "server-only" so unit tests can import it.
 */
import { z } from "zod";

import type { ApiErrorBody, ApiErrorCode } from "../../types.ts";
import { EnvError, parseOrigins } from "../env.ts";
import { AiUnavailableError } from "../ai/providers.ts";
import { SiteStoreError } from "./store.ts";

export class HttpError extends Error {
  status: number;
  code: ApiErrorCode;
  headers: Record<string, string>;
  fields: { path: string; message: string }[] | undefined;
  constructor(
    status: number,
    code: ApiErrorCode,
    message: string,
    extra: { headers?: Record<string, string>; fields?: { path: string; message: string }[] } = {},
  ) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.headers = extra.headers ?? {};
    this.fields = extra.fields;
  }
}

export function jsonError(
  code: ApiErrorCode,
  message: string,
  status: number,
  headers: Record<string, string> = {},
  fields?: { path: string; message: string }[],
): Response {
  const body: ApiErrorBody = { error: { code, message, ...(fields ? { fields } : {}) } };
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

export function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "local";
}

/**
 * Blocks cross-site requests that carry cookies. Browsers always send Origin on
 * POST/PUT, so a different origin is refused. Requests with no Origin (curl,
 * tests) still need a valid owner session or are public and rate limited.
 */
export function assertSameOrigin(req: Request): void {
  const origin = req.headers.get("origin");
  if (!origin) return;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    throw new HttpError(403, "FORBIDDEN", "Cross-site requests are not allowed.");
  }
  // ALLOWED_ORIGINS (env.ts) lists the other sites that may call this one.
  const allowed = parseOrigins(process.env.ALLOWED_ORIGINS, process.env.NODE_ENV === "production").origins;
  if (parsed.host !== host && !allowed.includes(parsed.origin)) throw new HttpError(403, "FORBIDDEN", "Cross-site requests are not allowed.");
}

/**
 * Stricter than assertSameOrigin, for signing in and out: only this site's own
 * pages may call, so a browser Origin must be present and must match.
 */
export function assertBrowserOrigin(req: Request): void {
  if (!req.headers.get("origin") || req.headers.get("sec-fetch-site") === "cross-site") {
    throw new HttpError(403, "FORBIDDEN", "Cross-site requests are not allowed.");
  }
  assertSameOrigin(req);
}

export const MAX_JSON_BYTES = 120_000;

/** Reads and validates a JSON body without ever trusting its size or shape. */
export async function readJson<T>(req: Request, schema: z.ZodType<T>, maxBytes = MAX_JSON_BYTES): Promise<T> {
  if (!(req.headers.get("content-type") ?? "").toLowerCase().includes("application/json")) {
    throw new HttpError(415, "UNSUPPORTED_MEDIA", "Send JSON with a Content-Type of application/json.");
  }
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new HttpError(413, "PAYLOAD_TOO_LARGE", "That request is too large.");
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, "PAYLOAD_TOO_LARGE", "That request is too large.");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new HttpError(400, "INVALID_REQUEST", "That request was not valid JSON.");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    // Which fields and why. Never the values.
    const fields = parsed.error.issues.slice(0, 20).map((i) => ({ path: i.path.join("."), message: i.message }));
    throw new HttpError(422, "VALIDATION_FAILED", "Some details need fixing.", { fields });
  }
  return parsed.data;
}

/** Turns any error thrown by a route into a response that leaks nothing internal. */
export function toResponse(err: unknown): Response {
  if (err instanceof HttpError) return jsonError(err.code, err.message, err.status, err.headers, err.fields);
  if (err instanceof SiteStoreError) {
    if (err.code === "BAD_ID") return jsonError("INVALID_REQUEST", "Invalid business id.", 400);
    if (err.code === "BAD_TRANSITION" || err.code === "SLUG_TAKEN") {
      return jsonError("CONFLICT", "That action isn't available for this site right now.", 409);
    }
    return jsonError("INVALID_REQUEST", "That request could not be processed.", 400);
  }
  if (err instanceof AiUnavailableError) {
    console.error(`[sites] AI unavailable: ${err.failures.join(" | ")}`);
    const notConfigured = err.failures.length > 0 && err.failures.every((f) => f.endsWith("not configured"));
    return notConfigured
      ? jsonError("AI_NOT_CONFIGURED", "The website builder is not set up yet.", 503)
      : jsonError("AI_UNAVAILABLE", "The website builder is busy right now. Please try again in a minute.", 503, { "Retry-After": "60" });
  }
  if (err instanceof EnvError) {
    console.error(`[sites] ${err.message}`);
    return jsonError("AI_NOT_CONFIGURED", "The website builder is not set up yet.", 503);
  }
  console.error("[sites] unexpected error", (err as Error)?.name, (err as Error)?.message);
  return jsonError("UPSTREAM_ERROR", "Something went wrong. Please try again.", 500);
}
