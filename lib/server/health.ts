/**
 * What GET /health says. It tells a load balancer or uptime check whether the
 * server is up and its configuration is valid. It never shows which setting is
 * wrong, a value, or anything about the data.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { loadServerEnv, type EnvResult } from "./env.ts";

export interface Health {
  status: number;
  body: { status: "ok" | "misconfigured" };
}

export function healthOf(result: EnvResult = loadServerEnv()): Health {
  return result.ok ? { status: 200, body: { status: "ok" } } : { status: 503, body: { status: "misconfigured" } };
}
