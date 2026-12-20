/**
 * Request and response shapes for the /api/sites routes. Shared by the routes
 * (which validate with these) and the browser (which sends them).
 */
import { z } from "zod";

import {
  businessIdSchema,
  intakeFactsSchema,
  siteCopySchema,
  siteStatusSchema,
  type CheckIssue,
  type IntakeFacts,
  type SiteCopy,
  type SiteDraft,
} from "./schemas.ts";

export const contactSchema = z.string().trim().min(5).max(120);

export const verifyRequestSchema = z.object({ businessId: businessIdSchema, contact: contactSchema });
export const verifyConfirmSchema = z.object({
  businessId: businessIdSchema,
  contact: contactSchema,
  code: z.string().trim().regex(/^\d{6}$/, "enter the 6-digit code"),
});
export const generateRequestSchema = z.object({ businessId: businessIdSchema, facts: intakeFactsSchema });
export const undoRequestSchema = z.object({ businessId: businessIdSchema });

export const regenerateRequestSchema = z.object({
  businessId: businessIdSchema,
  section: z.enum(["hero", "about", "services", "cta", "meta"]),
  /** A style hint from the owner. Treated as untrusted text. */
  note: z.string().trim().max(200).optional(),
});
export const saveRequestSchema = z.object({
  businessId: businessIdSchema,
  facts: intakeFactsSchema.optional(),
  copy: siteCopySchema.optional(),
});
export const businessOnlySchema = z.object({ businessId: businessIdSchema });
export const optOutSchema = z.object({ slug: z.string().min(3).max(64) });

/* ── responses ── */

export interface OwnerSiteView {
  businessId: string;
  status: z.infer<typeof siteStatusSchema>;
  url: string | null;
  slug: string | null;
  verifiedAt: string | null;
  contactMasked: string | null;
  publishedAt: string | null;
  /** True while an operator still has to approve the claim: publishing waits for that. */
  awaitingReview: boolean;
}

export interface DraftResponse {
  /** "ok" passed every check and the review; "needs_owner" has issues for the owner to resolve. */
  status: "ok" | "needs_owner";
  draft: SiteDraft;
  /** The sanitized page as it would be published. Show it in a sandboxed iframe. */
  html: string;
  issues: CheckIssue[];
  criticReasons?: string[];
  reviewed?: boolean;
  fixRounds?: number;
  site: OwnerSiteView;
  /** Whether the change before this one can be brought back. */
  canUndo?: boolean;
}

export interface SiteStateResponse {
  site: OwnerSiteView;
  draft: SiteDraft | null;
  html: string | null;
  issues: CheckIssue[];
  canUndo?: boolean;
}

export interface VerifyRequestResponse {
  sent: true;
  channel: "email" | "phone";
  masked: string;
  expiresInSeconds: number;
  /** Only when OTP_DEV_ECHO=1 outside production, so automated tests can read the code. */
  devCode?: string;
}

export type { IntakeFacts, SiteCopy };
