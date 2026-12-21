/**
 * Shared atomic rate-limit storage backed by Postgres (Neon), reusing the same
 * connection helper as `lib/server/storage/files.ts`.
 *
 * - Keys are stored only as HMAC-SHA256 digests (never raw IPs or emails).
 * - Low/moderate policies (`max <= 500`) use an exact sliding window via
 *   `INSERT ... ON CONFLICT DO UPDATE ... WHERE`.
 * - High-ceiling policies (`max > 500`) use an atomic fixed-window counter.
 * - Any database error is thrown so callers fail closed with HTTP 503.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import type { Query } from "./files.ts";

export interface RateLimitPolicy {
  max: number;
  windowMs: number;
}

export type RateLimitCheck = { ok: true } | { ok: false; retryAfterSeconds: number };

export interface RateLimitStore {
  check(key: string, policy: RateLimitPolicy, now: number, cost?: number): Promise<RateLimitCheck>;
}

export const RATE_LIMIT_TABLE = "essex_rate_limits";

export const RATE_LIMIT_SCHEMA = `CREATE TABLE IF NOT EXISTS ${RATE_LIMIT_TABLE} (
  key text PRIMARY KEY,
  hits bigint[] NOT NULL DEFAULT ARRAY[]::bigint[],
  window_start bigint NOT NULL DEFAULT 0,
  count integer NOT NULL DEFAULT 0,
  expires_at bigint NOT NULL
)`;

const SLIDING_MAX_LIMIT = 500;
const CLEANUP_INTERVAL_MS = 10 * 60_000;

export function createPostgresRateLimitStore(query: Query): RateLimitStore {
  let ready: Promise<unknown> | null = null;
  let lastCleanup = 0;

  function prepared(): Promise<unknown> {
    ready ??= query(RATE_LIMIT_SCHEMA, [])
      .catch(() => query(RATE_LIMIT_SCHEMA, []))
      .catch((err) => {
        ready = null;
        throw err;
      });
    return ready;
  }

  async function run(text: string, values: unknown[]) {
    await prepared();
    return query(text, values);
  }

  function maybeCleanup(now: number) {
    if (now - lastCleanup < CLEANUP_INTERVAL_MS) return;
    lastCleanup = now;
    void run(`DELETE FROM ${RATE_LIMIT_TABLE} WHERE expires_at < $1`, [now]).catch(() => {
      // Cleanup is best-effort; never interrupt request handling.
    });
  }

  async function checkSliding(key: string, policy: RateLimitPolicy, now: number, cost: number): Promise<RateLimitCheck> {
    const expiresAt = now + policy.windowMs;
    const rows = await run(
      `INSERT INTO ${RATE_LIMIT_TABLE} (key, hits, window_start, count, expires_at)
       VALUES ($1, array_fill($2::bigint, ARRAY[$5::int]), 0, 0, $6)
       ON CONFLICT (key) DO UPDATE SET
         hits = array_cat(
           COALESCE((SELECT array_agg(ts ORDER BY ts) FROM unnest(${RATE_LIMIT_TABLE}.hits) AS ts WHERE ts > $2::bigint - $3::bigint), ARRAY[]::bigint[]),
           array_fill($2::bigint, ARRAY[$5::int])
         ),
         expires_at = GREATEST(${RATE_LIMIT_TABLE}.expires_at, $6::bigint)
       WHERE COALESCE((SELECT count(*) FROM unnest(${RATE_LIMIT_TABLE}.hits) AS ts WHERE ts > $2::bigint - $3::bigint), 0) + $5::int <= $4::int
       RETURNING 1 AS allowed`,
      [key, now, policy.windowMs, policy.max, cost, expiresAt],
    );
    if (rows.length > 0) return { ok: true };

    const [oldestRow] = await run(
      `SELECT ts AS oldest
       FROM ${RATE_LIMIT_TABLE}, unnest(hits) AS ts
       WHERE key = $1 AND ts > $2::bigint - $3::bigint
       ORDER BY ts
       OFFSET GREATEST(0, (SELECT count(*) FROM ${RATE_LIMIT_TABLE}, unnest(hits) AS ts WHERE key = $1 AND ts > $2::bigint - $3::bigint) + $5::int - $4::int - 1)
       LIMIT 1`,
      [key, now, policy.windowMs, policy.max, cost],
    );
    const oldest = Number(oldestRow?.oldest ?? now);
    return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((oldest + policy.windowMs - now) / 1000)) };
  }

  async function checkFixed(key: string, policy: RateLimitPolicy, now: number, cost: number): Promise<RateLimitCheck> {
    const windowStart = Math.floor(now / policy.windowMs) * policy.windowMs;
    const expiresAt = windowStart + policy.windowMs;
    const rows = await run(
      `INSERT INTO ${RATE_LIMIT_TABLE} (key, hits, window_start, count, expires_at)
       VALUES ($1, ARRAY[]::bigint[], $2::bigint, $4::int, $5::bigint)
       ON CONFLICT (key) DO UPDATE SET
         window_start = CASE WHEN ${RATE_LIMIT_TABLE}.window_start = $2::bigint THEN ${RATE_LIMIT_TABLE}.window_start ELSE $2::bigint END,
         count = CASE WHEN ${RATE_LIMIT_TABLE}.window_start = $2::bigint THEN ${RATE_LIMIT_TABLE}.count + $4::int ELSE $4::int END,
         expires_at = GREATEST(${RATE_LIMIT_TABLE}.expires_at, $5::bigint)
       WHERE ${RATE_LIMIT_TABLE}.window_start < $2::bigint OR (${RATE_LIMIT_TABLE}.window_start = $2::bigint AND ${RATE_LIMIT_TABLE}.count + $4::int <= $3::int)
       RETURNING 1 AS allowed`,
      [key, windowStart, policy.max, cost, expiresAt],
    );
    if (rows.length > 0) return { ok: true };
    return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((expiresAt - now) / 1000)) };
  }

  return {
    async check(key, policy, now, cost = 1) {
      if (cost > policy.max) {
        return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil(policy.windowMs / 1000)) };
      }
      const result = policy.max <= SLIDING_MAX_LIMIT
        ? await checkSliding(key, policy, now, cost)
        : await checkFixed(key, policy, now, cost);
      maybeCleanup(now);
      return result;
    },
  };
}
