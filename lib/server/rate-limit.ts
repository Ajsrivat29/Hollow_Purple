import "server-only";

import type { NextRequest } from "next/server";

import { RATE_LIMIT } from "@/config/search";
import { singleton } from "@/lib/server/cache";
import { errorJson } from "@/lib/server/errors";

interface Window {
  start: number;
  count: number;
}

const windows = singleton("rateLimit", () => new Map<string, Window>());

function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "local";
}

/**
 * Fixed-window per-IP limiter protecting the Google quota from a runaway
 * client. In-memory, so it's per server instance — fine for a single node;
 * use a shared store (e.g. Redis) if you scale out.
 */
export function rateLimit(req: NextRequest, cost = 1): Response | null {
  const now = Date.now();
  const ip = clientIp(req);
  let w = windows.get(ip);
  if (!w || now - w.start >= RATE_LIMIT.windowMs) {
    w = { start: now, count: 0 };
    windows.set(ip, w);
  }
  w.count += cost;

  if (windows.size > 5000) {
    for (const [key, value] of windows) {
      if (now - value.start >= RATE_LIMIT.windowMs) windows.delete(key);
    }
  }

  if (w.count > RATE_LIMIT.maxRequests) {
    const retryAfter = Math.ceil((w.start + RATE_LIMIT.windowMs - now) / 1000);
    return errorJson("RATE_LIMITED", "Too many searches in a short time. Please wait a moment.", 429, {
      "Retry-After": String(Math.max(retryAfter, 1)),
    });
  }
  return null;
}
