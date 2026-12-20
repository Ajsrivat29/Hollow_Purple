/**
 * Shared data shapes for the free website builder: what the owner tells us,
 * what the AI plans and writes, what is stored, and how a business's site is
 * tracked. No server-only imports, so the browser and Node scripts can use it.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { z } from "zod";

/* ───────────────────────────── site status ───────────────────────────── */

export const SITE_STATUSES = ["none", "draft", "claimed", "published", "taken_down"] as const;
export type SiteStatus = (typeof SITE_STATUSES)[number];
export const siteStatusSchema = z.enum(SITE_STATUSES);

/**
 * none        no site yet (this is the default and is never stored)
 * draft       an UNCLAIMED draft we pre-generated; public, labelled, noindex
 * claimed     a verified owner is working on it; not public
 * published   the owner published it; public and indexable
 * taken_down  removed by the owner or an opt-out; never served
 */
const ALLOWED_TRANSITIONS: Record<SiteStatus, SiteStatus[]> = {
  none: ["draft", "claimed"],
  draft: ["claimed", "taken_down"],
  claimed: ["published", "taken_down"],
  published: ["claimed", "taken_down"],
  taken_down: ["claimed"],
};

export function canTransition(from: SiteStatus, to: SiteStatus): boolean {
  return from === to || ALLOWED_TRANSITIONS[from].includes(to);
}

/* ───────────────────────────── primitives ────────────────────────────── */

const noControlChars = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
/** Trim, drop control characters, collapse runs of spaces. Newlines are kept for paragraphs. */
const cleanText = (s: string) =>
  noControlChars(s)
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const text = (max: number) => z.string().transform(cleanText).pipe(z.string().min(1).max(max));
const optionalText = (max: number) =>
  z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().transform(cleanText).pipe(z.string().min(1).max(max)).optional(),
  );

export const SITE_ID = /^[A-Za-z0-9_-]{1,128}$/;
/** Business ids (osm-node-123, Google place ids, demo ids) are used in file names, so keep them boring. */
export const businessIdSchema = z.string().regex(SITE_ID, "invalid business id");

export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const slugSchema = z.string().min(3).max(64).regex(SLUG, "invalid slug");

const httpsUrl = z
  .string()
  .trim()
  .max(300)
  .refine((v) => {
    try {
      return new URL(v).protocol === "https:";
    } catch {
      return false;
    }
  }, "must be an https link");

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "use HH:MM");

/* ─────────────────────────── what the owner tells us ─────────────────── */

export const SITE_CATEGORIES = ["restaurant", "salon", "repair", "medical", "retail"] as const;
export type SiteCategory = (typeof SITE_CATEGORIES)[number];

export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Day = (typeof DAYS)[number];
export const DAY_LABELS: Record<Day, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

export const hoursEntrySchema = z
  .object({
    day: z.enum(DAYS),
    closed: z.boolean().optional(),
    open: hhmm.optional(),
    close: hhmm.optional(),
  })
  .refine((h) => h.closed === true || (h.open !== undefined && h.close !== undefined), {
    message: "give opening and closing times, or mark the day closed",
  });
export type HoursEntry = z.infer<typeof hoursEntrySchema>;

export const serviceSchema = z.object({
  name: text(80),
  /** The owner's own description. The AI may rephrase it but never add to it. */
  description: optionalText(240),
  /** Shown exactly as typed, e.g. "$25" or "from $40". */
  price: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z
      .string()
      .trim()
      .min(1)
      .max(24)
      .regex(/\d/, "a price needs a number")
      .regex(/^[\w$.,–\- /+]+$/, "unusual characters in price")
      .optional(),
  ),
});
export type Service = z.infer<typeof serviceSchema>;

export const photoSchema = z.object({
  /** Id returned by the upload route. */
  id: z.string().regex(/^[a-f0-9]{16,64}\.(jpg|png|webp)$/, "invalid photo id"),
  alt: text(120),
});
export type Photo = z.infer<typeof photoSchema>;

export const intakeFactsSchema = z.object({
  businessName: text(100),
  category: z.enum(SITE_CATEGORIES),
  /** A phrase in the owner's own words, shown as is if present. */
  tagline: optionalText(100),
  /** The owner's own description of the business. The AI may tighten it, never add to it. */
  about: optionalText(900),
  /** A year, only if the owner states it. */
  established: z.preprocess(
    (v) => (v === "" || v === null ? undefined : v),
    z.coerce.number().int().min(1800).max(2100).optional(),
  ),
  phone: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z
      .string()
      .trim()
      .max(30)
      .refine((v) => v.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "").length === 10, "use a 10-digit US phone number")
      .optional(),
  ),
  email: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.email().max(120).optional()),
  address: z
    .object({
      street: text(100),
      town: text(60),
      state: z.literal("NJ").default("NJ"),
      zip: z.string().regex(/^\d{5}$/, "5-digit ZIP"),
    })
    .optional(),
  hours: z.array(hoursEntrySchema).max(7).optional(),
  services: z.array(serviceSchema).max(24).default([]),
  photos: z.array(photoSchema).max(6).default([]),
  logo: photoSchema.optional(),
  facebookUrl: z.preprocess((v) => (v === "" ? undefined : v), httpsUrl.optional()),
  instagramUrl: z.preprocess((v) => (v === "" ? undefined : v), httpsUrl.optional()),
  /** The owner's own booking, ordering or menu link. */
  actionUrl: z.preprocess((v) => (v === "" ? undefined : v), httpsUrl.optional()),
  /** Owner's brand colour. If it fails contrast rules it is adjusted. */
  accentColor: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.string().regex(/^#[0-9a-fA-F]{6}$/, "use a #RRGGBB colour").optional(),
  ),
});
export type IntakeFacts = z.infer<typeof intakeFactsSchema>;

/* ───────────────────────── what the AI plans and writes ──────────────── */

export const SECTION_IDS = ["about", "services", "gallery", "hours", "contact"] as const;
export type SectionId = (typeof SECTION_IDS)[number];

export const planSchema = z.object({
  /** One sentence on the angle to take, using only the facts. */
  angle: z.string().min(1).max(240),
  tone: z.string().min(1).max(80),
  /** Order of sections below the hero. Sections without facts are dropped by code. */
  sections: z.array(z.enum(SECTION_IDS)).min(1).max(SECTION_IDS.length),
  /** Facts to lead with, quoted from the owner's data. */
  emphasis: z.array(z.string().min(1).max(120)).max(5).default([]),
  /** The planner's task for each writer, in order. */
  tasks: z.array(z.string().max(300)).max(6).optional().catch(undefined),
});
export type Plan = z.infer<typeof planSchema>;

export const serviceBlurbSchema = z.object({
  /** Index into facts.services. */
  index: z.number().int().min(0).max(23),
  blurb: z.string().min(1).max(200),
});

export const siteCopySchema = z.object({
  heroHeadline: z.string().min(1).max(90),
  heroSubheadline: z.string().max(220).default(""),
  aboutTitle: z.string().max(60).default(""),
  aboutParagraphs: z.array(z.string().min(1).max(600)).max(3).default([]),
  servicesIntro: z.string().max(220).default(""),
  serviceBlurbs: z.array(serviceBlurbSchema).max(24).default([]),
  ctaLabel: z.string().min(1).max(30).default("Get in touch"),
  metaDescription: z.string().min(1).max(170),
});
export type SiteCopy = z.infer<typeof siteCopySchema>;

export const criticVerdictSchema = z.object({
  pass: z.boolean(),
  /** Index of the best candidate. */
  best: z.number().int().min(0).max(9),
  reasons: z.array(z.string().min(1).max(300)).max(12).default([]),
  /** Specific edits for the writer when pass is false. */
  fixes: z.array(z.string().min(1).max(300)).max(12).default([]),
});
export type CriticVerdict = z.infer<typeof criticVerdictSchema>;

/* ───────────────────────────── stored drafts ─────────────────────────── */

export const checkIssueSchema = z.object({
  severity: z.enum(["error", "warning"]),
  code: z.string(),
  message: z.string(),
});
export type CheckIssue = z.infer<typeof checkIssueSchema>;

export const siteDraftSchema = z.object({
  version: z.literal(1),
  facts: intakeFactsSchema,
  plan: planSchema.optional(),
  copy: siteCopySchema,
  /** Which of the three writer variants this came from. */
  variant: z.number().int().min(0).max(9).optional(),
  generatedAt: z.string(),
  updatedAt: z.string(),
  /** Result of the deterministic checks on the last render. */
  issues: z.array(checkIssueSchema).default([]),
  /** Set when the pipeline stopped with problems for the owner to fix. */
  needsOwnerAttention: z.boolean().default(false),
});
export type SiteDraft = z.infer<typeof siteDraftSchema>;

/* ───────────────────────────── owner promotions ──────────────────────── */

export const PROMOTION_LIMITS = { perBusiness: 3, title: 60, description: 240, code: 24, daysAhead: 366 } as const;

export const promotionIdSchema = z.string().regex(/^[a-f0-9]{16}$/, "invalid promotion id");

/** A promotion as stored. It is validated more strictly on the way in (lib/account/api.ts). */
export const promotionSchema = z.object({
  id: promotionIdSchema,
  title: z.string().min(1).max(PROMOTION_LIMITS.title),
  description: z.string().min(1).max(PROMOTION_LIMITS.description),
  code: z.string().max(PROMOTION_LIMITS.code).optional(),
  /** The last day it runs, as the owner picked it, "YYYY-MM-DD". */
  endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** The end of that day in New Jersey. */
  expiresAt: z.string(),
});
export type Promotion = z.infer<typeof promotionSchema>;

const noLinks = (v: string) => !/(https?:\/\/|www\.)/i.test(v);
const oneLine = (max: number) =>
  z
    .string()
    .transform((v) => v.replace(/\s+/g, " "))
    .pipe(text(max))
    .refine(noLinks, "Links aren’t allowed in promotions.");

/** What an owner types when adding or changing a promotion. With an id, it changes that one. */
export const promotionInputSchema = z.object({
  businessId: businessIdSchema,
  id: promotionIdSchema.optional(),
  title: oneLine(PROMOTION_LIMITS.title),
  description: oneLine(PROMOTION_LIMITS.description),
  code: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().trim().max(PROMOTION_LIMITS.code).regex(/^[A-Za-z0-9-]+$/, "Use letters, numbers and dashes.").optional(),
  ),
  endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the last day it runs."),
});
export type PromotionInput = z.infer<typeof promotionInputSchema>;

/* ─────────────────────── the business's site record ──────────────────── */

/** What website the business has here: nothing, a saved draft, or a live page. */
export const WEBSITE_STATUSES = ["none", "draft", "published"] as const;
export type WebsiteStatus = (typeof WEBSITE_STATUSES)[number];

const recordFields = z.object({
  businessId: businessIdSchema,
  siteStatus: z.enum(SITE_STATUSES),
  /** The link the map shows: "/b/<slug>" while published. */
  websiteUrl: z.string().nullable(),
  siteSlug: slugSchema.nullable(),
  /** Path of the published HTML relative to the sites data folder. */
  siteHtmlPath: z.string().nullable(),
  /** Masked contact the owner verified with. We keep a hash, never the raw address or number. */
  claimedBy: z
    .object({
      channel: z.enum(["email", "phone"]),
      masked: z.string().max(80),
      contactHash: z.string().length(64),
      /** True when the contact matches the phone or email already on the business record. */
      matchesRecord: z.boolean(),
    })
    .nullable(),
  claimVerifiedAt: z.string().nullable(),
  /** When an operator approved the current claim. Matters only where claim review is on. */
  approvedAt: z.string().nullable().default(null),
  /**
   * When the owner first signed up or signed in with an emailed code. Set only by
   * the server. While set, the public site never invites anyone to set this
   * business up. Only an operator releasing a wrong claim clears it.
   */
  ownerActivatedAt: z.string().nullable(),
  /** Kept up to date by the store from the record and the saved draft. */
  websiteStatus: z.enum(WEBSITE_STATUSES),
  /** Promotions the current owner has put on the listing. */
  promotions: z.array(promotionSchema).max(20).default([]),
  optOut: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
  publishedAt: z.string().nullable().default(null),
  takenDownAt: z.string().nullable().default(null),
  takenDownReason: z.enum(["owner", "opt_out", "moderation"]).nullable().default(null),
});
export type SiteRecord = z.infer<typeof recordFields>;

/**
 * Records saved before activation existed lack the two fields above. A claim in
 * one was made with a verified code, so it counts as activated from that moment.
 */
function upgradeRecord(raw: unknown): unknown {
  if (typeof raw !== "object" || raw === null) return raw;
  const r = raw as Record<string, unknown>;
  return {
    ...r,
    ownerActivatedAt: "ownerActivatedAt" in r ? r.ownerActivatedAt : r.claimedBy ? (r.claimVerifiedAt ?? null) : null,
    websiteStatus: "websiteStatus" in r ? r.websiteStatus : r.siteStatus === "published" || r.siteStatus === "draft" ? r.siteStatus : "none",
  };
}

export const siteRecordSchema = z.preprocess(upgradeRecord, recordFields);

/** The site fields that extend a business record (the spec's data-model additions). */
export interface SiteFields {
  websiteUrl?: string | null;
  siteStatus?: SiteStatus;
  siteSlug?: string | null;
  siteHtmlPath?: string | null;
  claimedBy?: SiteRecord["claimedBy"];
  claimVerifiedAt?: string | null;
  optOut?: boolean;
}

export function emptySiteRecord(businessId: string, now = new Date().toISOString()): SiteRecord {
  return {
    businessId,
    siteStatus: "none",
    websiteUrl: null,
    siteSlug: null,
    siteHtmlPath: null,
    claimedBy: null,
    claimVerifiedAt: null,
    approvedAt: null,
    ownerActivatedAt: null,
    websiteStatus: "none",
    promotions: [],
    optOut: false,
    createdAt: now,
    updatedAt: now,
    publishedAt: null,
    takenDownAt: null,
    takenDownReason: null,
  };
}
