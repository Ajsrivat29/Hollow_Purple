import "server-only";

import type { NextRequest } from "next/server";

import { RATE_LIMIT } from "@/config/search";
import { singleton } from "@/lib/server/cache";
import { errorJson } from "@/lib/server/errors";
import { clientIp, HttpError } from "@/lib/server/sites/http";
import { getRuntime } from "@/lib/server/sites/runtime";
import { databaseUrl } from "@/lib/server/storage/files";

interface Window {
  start: number;
  count: number;
}

const windows = singleton("rateLimit", () => new Map<string, Window>());

/**
 * Fixed-window per-IP limiter protecting directory and external API quotas.
 * In multi-instance Postgres deployments it delegates to the shared atomic
 * runtime limiter (failing closed with 503 if the datastore is unreachable);
 * locally it stays in memory.
 */
export async function rateLimit(req: NextRequest, cost = 1): Promise<Response | null> {
  const ip = clientIp(req);
  if (databaseUrl() || process.env.DATA_STORE === "database") {
    try {
      const check = await getRuntime().limiter.checkAsync(
        `search:ip:${ip}`,
        { max: RATE_LIMIT.maxRequests, windowMs: RATE_LIMIT.windowMs },
        cost,
      );
      if (!check.ok) {
        return errorJson("RATE_LIMITED", "Too many searches in a short time. Please wait a moment.", 429, {
          "Retry-After": String(Math.max(check.retryAfterSeconds, 1)),
        });
      }
      return null;
    } catch (err) {
      if (err instanceof HttpError) {
        return errorJson(err.code, err.message, err.status, err.headers);
      }
      return errorJson("UPSTREAM_ERROR", "Temporarily unavailable. Please try again in a moment.", 503, {
        "Retry-After": "30",
      });
    }
  }

  const now = Date.now();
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
