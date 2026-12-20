/** Where someone goes right after signing in: their own dashboard. Safe for the browser. */
import type { AccountView } from "./api.ts";

export const OWNER_DASHBOARD = "/dashboard";

/**
 * An owner with a business open goes to that shop's dashboard (with several, they
 * pick one first). Everyone else goes to the user dashboard of business websites.
 */
export function landingFor(account: Pick<AccountView, "role" | "businesses" | "confirmByCode">): string {
  if (account.role === "owner") return account.businesses.length ? OWNER_DASHBOARD : "/account";
  return account.confirmByCode ? "/account?google=confirm" : "/account";
}
