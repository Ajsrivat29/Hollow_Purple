/**
 * Who may use the Business tools (partner finder, promotion drafts): the
 * signed-in owner of that business, and nobody else. Someone not signed in, or
 * a user who owns nothing, or an owner naming another shop, gets nothing.
 *
 * It uses the same door as the dashboard: the business comes from the
 * server-side session and the records as they are now, and anything the
 * request names is only checked against it.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { POLICIES, type Limiter } from "../sites/limits.ts";
import type { SiteStore } from "../sites/store.ts";
import { createOwnerGate, type GateCaller, type OwnerContext } from "./gate.ts";
import type { AccountSessions } from "./session.ts";
import { activeBusiness, ownedBy } from "./tenant.ts";

export function createToolsDoor(deps: { store: SiteStore; sessions: AccountSessions; limiter: Limiter; log?: ((line: string) => void) | undefined }) {
  const { store, sessions } = deps;
  const gate = createOwnerGate({ area: "business-tools", store, sessions, limiter: deps.limiter, ipPolicy: POLICIES.toolsIp, log: deps.log });

  return {
    /** The signed-in owner's session, or 401 (not signed in) / 404 (signed in, but owns nothing). Looks at nothing the request carried. */
    resolve: (token: string | null | undefined, caller: GateCaller): Promise<OwnerContext> => gate.resolve(token, caller, "run", "toolsRun"),

    /** Only the business the session is working on may be named; any other is "not found", and logged. */
    async confirm(context: OwnerContext, caller: GateCaller, businessId: string): Promise<void> {
      await gate.scoped(context, caller, { businessId });
    },

    /**
     * For the page: is this business the one the signed-in session works on?
     * No sign-in, a user, or another shop's owner all give false, so the page
     * can't tell them apart.
     */
    async owns(token: string | null | undefined, businessId: string): Promise<boolean> {
      const session = await sessions.get(token);
      if (!session) return false;
      const record = activeBusiness(await ownedBy(store, session.contactHash), session.active);
      return record?.businessId === businessId;
    },
  };
}

export type ToolsDoor = ReturnType<typeof createToolsDoor>;
