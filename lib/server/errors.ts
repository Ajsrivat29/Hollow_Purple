import "server-only";

import type { ApiErrorBody, ApiErrorCode } from "@/lib/types";

export class PlacesApiError extends Error {
  constructor(
    public code: ApiErrorCode,
    message: string,
    public status: number,
    /** Upstream detail, logged server-side and only exposed in development. */
    public detail?: string,
  ) {
    super(message);
    this.name = "PlacesApiError";
  }
}

export function errorJson(
  code: ApiErrorCode,
  message: string,
  status: number,
  headers: Record<string, string> = {},
): Response {
  const body: ApiErrorBody = { error: { code, message } };
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

export function errorResponse(err: unknown): Response {
  if (err instanceof PlacesApiError) {
    if (err.status >= 500 || err.detail) {
      console.error(`[places] ${err.code}: ${err.message}${err.detail ? ` — ${err.detail}` : ""}`);
    }
    const message =
      process.env.NODE_ENV !== "production" && err.detail ? `${err.message} (${err.detail})` : err.message;
    return errorJson(err.code, message, err.status);
  }
  console.error("[places] unexpected error", err);
  return errorJson("UPSTREAM_ERROR", "Something went wrong while loading businesses.", 500);
}
