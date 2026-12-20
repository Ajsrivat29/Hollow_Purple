import type { Offer } from "@/lib/types";

/** Validates one offers.json entry; returns null (and the reason) when malformed. */
export function parseOffer(value: unknown): { offer: Offer | null; problem?: string } {
  if (!value || typeof value !== "object") return { offer: null, problem: "not an object" };
  const v = value as Record<string, unknown>;
  if (typeof v.title !== "string" || !v.title.trim()) return { offer: null, problem: "missing title" };
  if (typeof v.description !== "string") return { offer: null, problem: "missing description" };
  if (typeof v.expiresAt !== "string" || Number.isNaN(Date.parse(v.expiresAt))) {
    return { offer: null, problem: "expiresAt must be an ISO date" };
  }
  if (v.code !== undefined && typeof v.code !== "string") return { offer: null, problem: "code must be a string" };
  return {
    offer: {
      title: v.title.trim(),
      description: v.description.trim(),
      expiresAt: v.expiresAt,
      code: typeof v.code === "string" && v.code.trim() ? v.code.trim() : undefined,
      sample: v.sample === true,
    },
  };
}

export function isOfferActive(offer: Offer, now: number = Date.now()): boolean {
  return offer.expiresAt === null || Date.parse(offer.expiresAt) > now;
}
