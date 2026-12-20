import { timingSafeEqual } from "node:crypto";

import { runDailyOffers } from "@/lib/server/offer-daily";
import { databaseUrl } from "@/lib/server/storage/files";

/** Vercel's limit on the free plan. */
export const maxDuration = 300;

const noStore = { "Cache-Control": "no-store" };

function same(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * GET /api/cron/offers — the daily offer check (vercel.json). Takes no input and
 * answers with counts only. With CRON_SECRET set, only Vercel Cron may call it;
 * without, anyone can, which at most starts the day's due work a little early.
 * Elsewhere the app's own background scan does this, so the address doesn't exist.
 */
export async function GET(req: Request) {
  const authorization = req.headers.get("authorization") ?? "";
  if (!databaseUrl()) return Response.json({ error: "Not found" }, { status: 404, headers: noStore });
  const secret = process.env.CRON_SECRET?.trim();
  if (secret && !same(authorization, `Bearer ${secret}`)) return Response.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  try {
    return Response.json(await runDailyOffers(), { headers: noStore });
  } catch (err) {
    console.error(`[offers] event=daily_check_failed error=${(err as Error).name}`);
    return Response.json({ error: "The offer check failed" }, { status: 500, headers: noStore });
  }
}
