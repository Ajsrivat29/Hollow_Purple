/**
 * What drafts may state about a business: what its owner entered, else the
 * public listing. Shared by Voice Inbox and Reply Radar, whose fact checks
 * trust nothing else about the shop.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { displayAddress, displayPhone, orderedHours } from "../../sites/format.ts";
import type { SiteRecord } from "../../sites/schemas.ts";
import { TEMPLATES } from "../../sites/templates.ts";
import { GROUP_LABELS, type Profile } from "../analytics/store.ts";
import type { SiteStore } from "../sites/store.ts";
import type { BusinessProfile } from "../voice/checks.ts";

/** What the public directory says about a business. */
export type PublicListing = Omit<BusinessProfile, "services">;

export async function businessProfile(
  deps: { store: SiteStore; listing?: ((businessId: string) => Promise<PublicListing>) | undefined },
  record: SiteRecord,
  /** The business's analytics profile, already claimed for its current owner. */
  held: Profile,
): Promise<BusinessProfile> {
  const [draft, listing] = await Promise.all([
    deps.store.getDraft(record.businessId),
    deps.listing ? deps.listing(record.businessId).catch(() => null) : null,
  ]);
  const facts = draft?.facts;
  const hours = orderedHours(facts?.hours).map((h) => `${h.label}: ${h.range}`);
  return {
    name: (facts?.businessName || (held.demo ? held.name : listing?.name) || held.name || "your business").slice(0, 120),
    kind: facts ? TEMPLATES[facts.category].eyebrow : (listing?.kind ?? (held.group ? GROUP_LABELS[held.group] : null)),
    town: facts?.address?.town ?? listing?.town ?? null,
    address: facts?.address ? displayAddress(facts.address) : (listing?.address ?? null),
    phone: facts?.phone ? displayPhone(facts.phone) : (listing?.phone ?? null),
    hours: hours.length ? hours : (listing?.hours ?? []),
    services: (facts?.services ?? []).map((s) => ({ name: s.name, price: s.price ?? null })),
    about: facts?.about ?? facts?.tagline ?? listing?.about ?? null,
  };
}
