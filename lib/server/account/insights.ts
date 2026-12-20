/**
 * Visitor insights: how often a claimed business's listing was opened and its
 * website visited, counted per New Jersey day. Only numbers are kept: no
 * addresses, cookies or anything else about the visitor.
 *
 *   <dir>/<businessId>.json   { "days": { "YYYY-MM-DD": { listing, website } } }
 */
import path from "node:path";

import { z } from "zod";

import { businessIdSchema, type SiteRecord } from "../../sites/schemas.ts";
import { claimantTag, ownsBusiness, type OwnerSession } from "../sites/session.ts";
import type { SiteStore } from "../sites/store.ts";
import { readSavedJson, rm, writeAtomic } from "../storage/files.ts";
import { hasOwner, isRegisteredTo } from "./ownership.ts";
import { dayInNewJersey } from "./promotions.ts";
import type { AccountSessions } from "./session.ts";

export type VisitKind = "listing" | "website";

export const INSIGHT_DAYS = 30;
const KEEP_DAYS = 90;

const count = z.number().int().min(0);
const fileSchema = z.object({ days: z.record(z.string(), z.object({ listing: count, website: count })) });

const AUTOMATED = /bot|crawl|spider|slurp|preview|monitor|curl|wget|python-requests/i;

/** True for programs that say what they are, and for requests that say nothing. */
export const isAutomated = (userAgent: string | null) => !userAgent || AUTOMATED.test(userAgent);

export function createInsights(opts: { dir: string; now?: () => number }) {
  const now = opts.now ?? Date.now;
  const locks = new Map<string, Promise<unknown>>();
  const fileFor = (businessId: string) => path.join(opts.dir, `${businessIdSchema.parse(businessId)}.json`);
  const dayAgo = (n: number) => dayInNewJersey(new Date(now() - n * 86_400_000));

  async function read(businessId: string) {
    const parsed = fileSchema.safeParse(await readSavedJson(fileFor(businessId)));
    return parsed.success ? parsed.data : { days: {} as z.infer<typeof fileSchema>["days"] };
  }

  return {
    /** Adds one visit. Programs that say what they are aren't counted. */
    record(businessId: string, kind: VisitKind, userAgent: string | null): Promise<void> {
      if (isAutomated(userAgent)) return Promise.resolve();
      const run = async () => {
        const data = await read(businessId);
        const today = dayAgo(0);
        const entry = (data.days[today] ??= { listing: 0, website: 0 });
        entry[kind]++;
        const oldest = dayAgo(KEEP_DAYS);
        for (const day of Object.keys(data.days)) if (day < oldest) delete data.days[day];
        await writeAtomic(fileFor(businessId), JSON.stringify(data));
      };
      // One writer per business at a time, so no visit is lost.
      const next = (locks.get(businessId) ?? Promise.resolve()).then(run, run);
      locks.set(businessId, next.catch(() => undefined));
      return next;
    },

    async summary(businessId: string): Promise<{ days: number; listingViews: number; websiteViews: number }> {
      const data = await read(businessId);
      const from = dayAgo(INSIGHT_DAYS - 1);
      let listingViews = 0;
      let websiteViews = 0;
      for (const [day, entry] of Object.entries(data.days)) {
        if (day < from) continue;
        listingViews += entry.listing;
        websiteViews += entry.website;
      }
      return { days: INSIGHT_DAYS, listingViews, websiteViews };
    },

    remove: (businessId: string) => rm(fileFor(businessId), { force: true }),
  };
}

export type Insights = ReturnType<typeof createInsights>;

type Audience = { store: SiteStore; sessions: AccountSessions; now?: () => number };
type Visitor = { businessId: string; userAgent: string | null; accountToken: string | undefined; ownerSession: OwnerSession };

/** The claimed business a visit should count for, or null: unclaimed, a program, or the business's own signed-in owner. */
export async function countableBusiness(deps: Audience, visit: Visitor): Promise<SiteRecord | null> {
  if (!businessIdSchema.safeParse(visit.businessId).success || isAutomated(visit.userAgent)) return null;
  const record = await deps.store.get(visit.businessId);
  if (!record || !hasOwner(record)) return null;
  const account = await deps.sessions.get(visit.accountToken);
  if (account && isRegisteredTo(record, account.contactHash)) return null;
  const nowSeconds = Math.floor((deps.now ?? Date.now)() / 1000);
  if (ownsBusiness(visit.ownerSession, visit.businessId, nowSeconds) && visit.ownerSession.who?.[visit.businessId] === claimantTag(record.claimedBy!.contactHash)) return null;
  return record;
}

/** Counts a visit toward the daily totals. Returns the business when it counted. */
export async function countVisit(deps: Audience & { insights: Insights }, visit: Visitor & { kind: VisitKind }): Promise<SiteRecord | null> {
  const record = await countableBusiness(deps, visit);
  if (record) await deps.insights.record(visit.businessId, visit.kind, visit.userAgent);
  return record;
}
