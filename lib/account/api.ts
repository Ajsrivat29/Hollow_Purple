/**
 * Request and response shapes for the /api/account routes (the owner "User
 * Screen"). Shared by the routes, which validate with these, and the browser,
 * which sends them. No server-only imports.
 */
import { z } from "zod";

import { businessIdSchema, promotionIdSchema, type Promotion, type SiteStatus, type WebsiteStatus } from "../sites/schemas.ts";
import type { Offer } from "../types.ts";

export const CODE_LENGTH = 6;
/** How long the screen waits before "Resend code" can be used again. */
export const RESEND_COOLDOWN_SECONDS = 60;
/** The one answer to every request for a code, whether the email is new here or not. */
export const CODE_SENT_MESSAGE = "We emailed a 6-digit code to that address.";

/** Trimmed, lowercased, and strict about characters, so nothing odd reaches the mail transport. */
export const accountEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(120, "Enter a valid email address.")
  .pipe(z.email("Enter a valid email address."));

export const requestCodeSchema = z.object({ email: accountEmailSchema });

export const verifyCodeSchema = z.object({
  email: accountEmailSchema,
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code."),
});

/** The ID token Google One Tap hands the page. */
export const oneTapSchema = z.object({ credential: z.string().min(20).max(6_000) });
export type OneTapOffer = { enabled: false } | { enabled: true; clientId: string; nonce: string; scriptUrl: string };

export const removePromotionSchema = z.object({ businessId: businessIdSchema, id: promotionIdSchema });

export const changeEmailSchema = requestCodeSchema;
export const confirmEmailChangeSchema = verifyCodeSchema;
/** Moving an account to another email is only allowed this soon after signing in. */
export const RECENT_SIGN_IN_MINUTES = 15;

export interface EmailChangeResponse {
  expiresInSeconds: number;
  resendInSeconds: number;
  /** Only when OTP_DEV_ECHO=1 outside production. */
  devCode?: string;
}

export interface RequestCodeResponse {
  message: typeof CODE_SENT_MESSAGE;
  expiresInSeconds: number;
  resendInSeconds: number;
  /** Only when OTP_DEV_ECHO=1 outside production, so automated tests can read the code. */
  devCode?: string;
}

export interface AccountBusiness {
  businessId: string;
  name: string;
  /** Where this business's free website stands. Never "none" or "draft": those have no owner. */
  status: SiteStatus;
  /** What there is to edit in Website Studio. */
  websiteStatus: WebsiteStatus;
  /** "/b/<slug>" while the website is published. */
  siteUrl: string | null;
  verifiedAt: string;
  publishedAt: string | null;
  /** False when the listing can't be found in the directory right now. */
  listed: boolean;
  /** Offers on the directory listing that the owner didn't post. */
  offers: Pick<Offer, "title" | "description" | "expiresAt" | "code">[];
  /** The owner's own promotions, including ones that have ended. */
  promotions: (Promotion & { running: boolean })[];
  /** True while an operator still has to approve the claim: nothing new goes public until then. */
  awaitingReview: boolean;
  insights: { days: number; listingViews: number; websiteViews: number };
}

export type Role = "owner" | "user";

export interface AccountView {
  email: string;
  /** From Google, when they signed in that way. */
  name: string | null;
  role: Role;
  /** The only plan that exists today. */
  plan: "free";
  /** The businesses registered to this email, to choose between. Empty for a user. */
  choices: { businessId: string; name: string }[];
  /** The one the session is working on: at most one, and none until an owner of several has chosen. */
  businesses: AccountBusiness[];
  /** True for a Google sign-in that needs one email code before it can open a business. */
  confirmByCode: boolean;
  sessionExpiresAt: string;
}

/** What the header shows, and which ways of signing in work here. */
export interface WhoAmI {
  user: { name: string; role: Role } | null;
  google: boolean;
  /** False when no email provider is set up, so a code could never arrive. */
  emailCodes: boolean;
}

export const chooseBusinessSchema = z.strictObject({ businessId: businessIdSchema });

export interface AccountResponse {
  account: AccountView;
}
