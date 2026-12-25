/**
 * Amicable identifies businesses and people by UUID. Each is derived from our
 * business id, so every copy of the app arrives at the same one. A business has
 * one owner here, so the owner's id follows the business, not their email: it
 * survives a change of email.
 */
import { createHash } from "node:crypto";

function uuidFrom(text: string): string {
  const h = createHash("sha256").update(text).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export const amicableBusinessId = (businessId: string) => uuidFrom(`essex:business:${businessId}`);
export const amicableOwnerId = (businessId: string) => uuidFrom(`essex:owner:${businessId}`);

/** The address of a business's customer chat, ordering and call pages. Unique without asking any other copy. */
export function publicSlug(name: string, businessId: string): string {
  const words = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[\s_-]+/g, "-")
    .slice(0, 40)
    .replace(/^-|-$/g, "");
  return `${words || "business"}-${createHash("sha256").update(businessId).digest("hex").slice(0, 6)}`;
}
