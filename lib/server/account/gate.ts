/**
 * The one door to a signed-in owner's business, shared by Owner Analytics and
 * Voice Inbox.
 *
 * Which business is meant comes from one place only, `resolve`: it reads the
 * account session, lists the businesses that session's email is registered to
 * right now, and takes the one chosen on the session (or their only one). A
 * request that names a business anyway is only checked: anything but the
 * session's business is "not found", and logged. Users who own nothing get the
 * same answer.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { z } from "zod";

import type { SiteRecord } from "../../sites/schemas.ts";
import { HttpError } from "../sites/http.ts";
import { POLICIES, type Limiter, type Policy } from "../sites/limits.ts";
import type { SiteStore } from "../sites/store.ts";
import type { AccountSession, AccountSessions } from "./session.ts";
import { activeBusiness, ownedBy } from "./tenant.ts";

export interface GateCaller {
  ip: string;
}

/**
 * What the request carried, as it arrived (or how to read it). It is only looked
 * at after sign-in has been checked, so a stranger learns nothing from it.
 */
export type Input = unknown;

export async function accept<T>(schema: z.ZodType<T>, input: Input): Promise<T> {
  const raw = typeof input === "function" ? await (input as () => unknown)() : input;
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  // Which fields and why, never the values. Unknown fields (a business id, say) are refused.
  const fields = parsed.error.issues.slice(0, 10).map((i) => ({ path: i.path.join("."), message: i.message }));
  const unknown = parsed.error.issues.some((i) => i.code === "unrecognized_keys");
  throw new HttpError(422, "VALIDATION_FAILED", unknown ? "That request has settings we don’t accept." : (fields[0]?.message ?? "Some details need fixing."), { fields });
}

export const notSignedIn = () => new HttpError(401, "UNAUTHORIZED", "You're not signed in.");
export const notFound = () => new HttpError(404, "NOT_FOUND", "That isn’t available.");
const safeIp = (ip: string) => (/^[0-9A-Fa-f:.]{2,45}$/.test(ip) || ip === "local" ? ip : "invalid");

export interface OwnerContext {
  session: AccountSession;
  /** The signed-in owner's businesses, in a stable order. */
  records: SiteRecord[];
  /** The one being shown. Always one of `records`. */
  record: SiteRecord;
}

export function createOwnerGate(deps: {
  /** Names the log lines and keeps this feature's rate limits apart. */
  area: string;
  store: SiteStore;
  sessions: AccountSessions;
  limiter: Limiter;
  /** Applied per address before sign-in is even checked. */
  ipPolicy: Policy;
  log?: ((line: string) => void) | undefined;
}) {
  const { area, store, sessions, limiter } = deps;

  function audit(event: string, who: string, caller: GateCaller, extra = "") {
    deps.log?.(`[${area}] event=${event} who=${who} ip=${safeIp(caller.ip)}${extra ? ` ${extra}` : ""}`);
  }

  async function limit(who: string, caller: GateCaller, event: string, key: string, policy: Policy) {
    try {
      await limiter.enforceAsync([[key, policy]]);
    } catch (err) {
      if (err instanceof HttpError && err.code === "RATE_LIMITED") audit("rate_limited", who, caller, `action=${event}`);
      throw err;
    }
  }

  return {
    audit,
    limit,

    /** The only way to get a business. */
    async resolve(token: string | null | undefined, caller: GateCaller, event: string, policy: keyof typeof POLICIES): Promise<OwnerContext> {
      await limit("-", caller, event, `${area}:ip:${caller.ip}`, deps.ipPolicy);
      const session = await sessions.get(token);
      if (!session) {
        audit("denied", "-", caller, `action=${event} reason=not_signed_in`);
        throw notSignedIn();
      }
      const who = session.contactHash.slice(0, 12);
      const records = await ownedBy(store, session.contactHash);
      if (records.length === 0) {
        // A session that had a business and lost it is ended; a user never had one at all.
        if (session.owner) await sessions.destroy(token);
        audit("denied", who, caller, `action=${event} reason=${session.owner ? "session_revoked" : "not_an_owner"}`);
        throw session.owner ? notSignedIn() : notFound();
      }
      await limit(who, caller, event, `${area}:${policy}:${session.contactHash}`, POLICIES[policy]);
      const record = activeBusiness(records, session.active);
      if (!record) throw new HttpError(409, "CHOOSE_BUSINESS", "Choose a business first.");
      audit(event, who, caller, `business=${record.businessId}`);
      return { session, records, record };
    },

    /**
     * Reads what the request carried, and refuses it if it names a business other
     * than the allowed ones. What it names is never used.
     */
    async scoped(context: OwnerContext, caller: GateCaller, input: Input, allowed = [context.record.businessId]): Promise<unknown> {
      const raw = typeof input === "function" ? await (input as () => unknown)() : input;
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return raw;
      const { businessId, business_id, ...rest } = raw as Record<string, unknown>;
      for (const named of [businessId, business_id]) {
        if (named === undefined || allowed.includes(named as string)) continue;
        const shown = typeof named === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(named) ? named : "invalid";
        audit("denied", context.session.contactHash.slice(0, 12), caller, `reason=other_business business=${shown}`);
        throw notFound();
      }
      return rest;
    },
  };
}

export type OwnerGate = ReturnType<typeof createOwnerGate>;
