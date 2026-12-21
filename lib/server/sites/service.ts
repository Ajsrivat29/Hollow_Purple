/**
 * The website builder's business logic: verify owners, build and edit drafts,
 * publish and take down, serve pages, accept uploads.
 *
 * Every method takes plain inputs and returns plain data, with dependencies
 * injected, so it is tested without HTTP. The route files only parse the
 * request, call one method, and write the response.
 *
 * Rules enforced here, not in the routes:
 *  - only a verified owner of THAT business can read a draft, change it,
 *    publish it, take it down or upload to it. A signed-in account works on the
 *    one business its session is on; reaching for any other held business is
 *    "not found", and logged
 *  - owner methods touch a business only through its scoped handle (tenant.ts)
 *  - signing up activates the business: the public claim form closes for good and
 *    the owner comes back through their account (activation.ts)
 *  - where claim review is on, nothing is published until an operator approves
 *  - nothing is published while any deterministic check fails
 *  - saved and published HTML always comes from the renderer, never from the
 *    browser, and always goes through the sanitizer
 */
import { audited } from "../ai/audit.ts";
import { cleanCopy, type RegenerableSection } from "../ai/agents.ts";
import {
  generateSite,
  regenerateDraftSection,
  rebuildFromDraft,
  type PipelineLogEvent,
} from "../ai/pipeline.ts";
import type { AiClient } from "../ai/providers.ts";
import { awaitsReview, isRegisteredTo } from "../account/ownership.ts";
import { activeBusiness, openTenant, ownedBy, type Tenant } from "../account/tenant.ts";
import { claimClosed, OWNER_SIGN_IN_MESSAGE } from "./activation.ts";
import { buildPage } from "./build.ts";
import { hasErrors } from "../../sites/checks.ts";
import { assetUrlFor, escapeHtml } from "../../sites/format.ts";
import { isPubliclyServed, makeSlug } from "../../sites/overlay.ts";
import type { DraftResponse, OwnerSiteView, SiteStateResponse, VerifyRequestResponse } from "../../sites/api.ts";
import type { CheckIssue, IntakeFacts, SiteCopy, SiteDraft, SiteRecord } from "../../sites/schemas.ts";
import { HttpError } from "./http.ts";
import { POLICIES, type Limiter } from "./limits.ts";
import { normalizeContact, type OtpService } from "./otp.ts";
import { claimantTag, grantBusiness, ownsBusiness, revokeBusiness, type OwnerSession } from "./session.ts";
import type { SiteStore } from "./store.ts";
import { MAX_ASSETS_PER_BUSINESS, mimeForExtension, validateImage } from "./upload.ts";

export interface SitesDeps {
  store: SiteStore;
  limiter: Limiter;
  otp: OtpService;
  /** Created lazily so a missing key only affects the AI routes. */
  ai: () => AiClient;
  now?: () => Date;
  /** Echo one-time codes in the response (development and tests only). */
  otpDevEcho?: boolean;
  /** True when an operator has to approve a claim before it can publish. */
  claimReview?: boolean;
  /** Where lines an operator should see are written. */
  note?: (line: string) => void;
  /** The phone number on the business's listing, to tell if a claim matches it. */
  listingPhone?: (businessId: string) => Promise<string | null>;
  log?: (event: PipelineLogEvent) => void;
  random?: () => number;
}

export interface Caller {
  ip: string;
  session: OwnerSession;
  /** Fingerprint of the email signed in to an account, if any. From the server-side session only. */
  accountHash?: string | null;
  /** The business that session is working on. From the server-side session only. */
  accountActive?: string | null;
}

const ISSUE_LIMIT = 40;

export function createSitesService(deps: SitesDeps) {
  const { store, limiter } = deps;
  const now = () => deps.now?.() ?? new Date();
  const nowSeconds = () => Math.floor(now().getTime() / 1000);

  /* ── helpers ── */

  function ownerView(record: SiteRecord | null, businessId: string): OwnerSiteView {
    return {
      businessId,
      status: record?.siteStatus ?? "none",
      url: record && isPubliclyServed(record.siteStatus) && record.siteSlug ? `/b/${record.siteSlug}` : null,
      slug: record?.siteSlug ?? null,
      verifiedAt: record?.claimVerifiedAt ?? null,
      contactMasked: record?.claimedBy?.masked ?? null,
      publishedAt: record?.publishedAt ?? null,
      awaitingReview: Boolean(record?.claimedBy) && awaitsReview(record!, deps.claimReview ?? false),
    };
  }

  const ownerSignIn = (status: number) => new HttpError(status, "OWNER_SIGN_IN", OWNER_SIGN_IN_MESSAGE);

  /**
   * The scoped handle for this caller's own business, or a refusal. Signed in,
   * that is the business the session is on. A browser's own claim cookie counts
   * only for a phone claim (development), which has no account.
   */
  async function requireOwner(caller: Caller, businessId: string): Promise<{ record: SiteRecord; tenant: Tenant }> {
    const record = await store.get(businessId);
    const refuse = () => {
      // Signed in and reaching for a business someone else holds: say nothing about it, and note it.
      if (caller.accountHash && (record?.claimedBy || record?.ownerActivatedAt)) {
        deps.note?.(`[auth] event=denied who=${caller.accountHash.slice(0, 12)} reason=other_business business=${record.businessId}`);
        return new HttpError(404, "NOT_FOUND", "That business isn't in your account.");
      }
      return claimClosed(record) ? ownerSignIn(401) : new HttpError(401, "UNAUTHORIZED", "Please verify your contact details first.");
    };
    if (!record || !record.claimVerifiedAt || record.siteStatus === "none") throw refuse();

    const accountHash = caller.accountHash;
    const byAccount =
      Boolean(accountHash) &&
      isRegisteredTo(record, accountHash!) &&
      activeBusiness(await ownedBy(store, accountHash!), caller.accountActive)?.businessId === businessId;
    const claimant = record.claimedBy?.contactHash;
    const byPhone = (r: SiteRecord) =>
      r.claimedBy?.channel === "phone" &&
      ownsBusiness(caller.session, businessId, nowSeconds()) &&
      caller.session.who?.[businessId] === claimantTag(r.claimedBy.contactHash) &&
      // Taking a website down ends the browser's own claim.
      r.siteStatus !== "taken_down";
    if (!byAccount && !byPhone(record)) throw refuse();

    // Asked again at every read and write: the same holder as now, and not blocked since.
    const holds = byAccount
      ? (r: SiteRecord) => isRegisteredTo(r, accountHash!)
      : (r: SiteRecord) => r.claimedBy?.contactHash === claimant;
    return { record, tenant: openTenant(store, businessId, holds, refuse) };
  }

  async function assertUploadsExist(tenant: Tenant, facts: IntakeFacts) {
    const ids = [...facts.photos.map((p) => p.id), ...(facts.logo ? [facts.logo.id] : [])];
    const missing: { path: string; message: string }[] = [];
    for (const [i, id] of ids.entries()) {
      if (!(await tenant.getAsset(id))) missing.push({ path: `photos.${i}`, message: "that photo was not uploaded for this business" });
    }
    if (missing.length) throw new HttpError(422, "VALIDATION_FAILED", "Some photos are missing. Please upload them again.", { fields: missing });
  }

  const issuesOf = (issues: CheckIssue[]) => issues.slice(0, ISSUE_LIMIT);

  /* ── 1. verification ── */

  async function requestCode(caller: Caller, input: { businessId: string; contact: string }): Promise<VerifyRequestResponse> {
    const contact = normalizeContact(input.contact);
    const hash = deps.otp.contactHash(contact);
    await limiter.enforceAsync(
      [
        [`otp:c:${hash}`, POLICIES.otpRequestContact],
        [`otp:cb:${hash}`, POLICIES.otpRequestContactBurst],
        [`otp:ip:${caller.ip}`, POLICIES.otpRequestIp],
      ],
      "Too many codes requested. Please wait a few minutes.",
    );
    const existing = await store.get(input.businessId);
    if (existing?.siteStatus === "taken_down" && existing.takenDownReason === "moderation") {
      throw new HttpError(403, "FORBIDDEN", "This listing can't be claimed right now.");
    }
    // Refused whoever asks, so the answer says nothing about which email holds it.
    if (claimClosed(existing)) throw ownerSignIn(409);
    const { code, expiresInSeconds } = await deps.otp.request(input.businessId, contact);
    return {
      sent: true,
      channel: contact.channel,
      masked: contact.masked,
      expiresInSeconds,
      ...(deps.otpDevEcho ? { devCode: code } : {}),
    };
  }

  async function confirmCode(
    caller: Caller,
    input: { businessId: string; contact: string; code: string },
  ): Promise<{ session: OwnerSession; site: OwnerSiteView }> {
    await limiter.enforceAsync([[`otpc:ip:${caller.ip}`, POLICIES.otpConfirmIp]], "Too many attempts. Please wait a few minutes.");
    const contact = normalizeContact(input.contact);
    if (!deps.otp.confirm(input.businessId, contact, input.code)) {
      throw new HttpError(400, "INVALID_REQUEST", "That code is incorrect or has expired.");
    }
    let matchesRecord = false;
    try {
      const phone = contact.channel === "phone" ? await deps.listingPhone?.(input.businessId) : null;
      matchesRecord = Boolean(phone && phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "") === contact.value);
    } catch {
      matchesRecord = false;
    }
    const stamp = now().toISOString();
    const contactHash = deps.otp.contactHash(contact);
    const record = await store.update(input.businessId, (r) => {
      if (r.siteStatus === "taken_down" && r.takenDownReason === "moderation") {
        throw new HttpError(403, "FORBIDDEN", "This listing can't be claimed right now.");
      }
      // Checked again inside the write: someone may have signed up since the code was sent.
      // And nobody takes over a business, and its owner's drafts, with a different email.
      if (claimClosed(r) || (r.claimedBy && r.claimVerifiedAt && r.claimedBy.contactHash !== contactHash)) throw ownerSignIn(409);
      const keepStatus = r.siteStatus === "published" || r.siteStatus === "claimed";
      const sameOwner = r.claimedBy?.contactHash === contactHash;
      return {
        ...r,
        siteStatus: keepStatus ? r.siteStatus : "claimed",
        claimedBy: { channel: contact.channel, masked: contact.masked, contactHash, matchesRecord },
        claimVerifiedAt: stamp,
        // Same write as the claim, so one can't happen without the other.
        ownerActivatedAt: r.ownerActivatedAt ?? stamp,
        // An approval and promotions belong to the owner who had them.
        approvedAt: sameOwner ? r.approvedAt : null,
        promotions: sameOwner ? r.promotions : [],
        // A verified owner clears an opt-out that anyone could have filed.
        optOut: false,
        takenDownAt: keepStatus ? r.takenDownAt : null,
        takenDownReason: keepStatus ? r.takenDownReason : null,
      };
    });
    if (awaitsReview(record, deps.claimReview ?? false)) deps.note?.(`[claims] waiting for review: ${input.businessId} (see: npm run claims)`);
    return { session: grantBusiness(caller.session, input.businessId, nowSeconds(), contactHash), site: ownerView(record, input.businessId) };
  }

  /* ── 2. reading ── */

  /** Keeps the draft as it was, so the owner can undo what comes next. Nothing is kept when nothing changed. */
  async function remember(tenant: Tenant, before: SiteDraft | null, after: SiteDraft) {
    if (!before) return;
    if (JSON.stringify([before.facts, before.copy]) === JSON.stringify([after.facts, after.copy])) return;
    await tenant.putPreviousDraft(before);
  }
  const canUndo = async (tenant: Tenant) => (await tenant.getPreviousDraft()) !== null;

  async function getState(caller: Caller, businessId: string): Promise<SiteStateResponse> {
    await limiter.enforceAsync([[`read:ip:${caller.ip}`, POLICIES.read]]);
    const { record, tenant } = await requireOwner(caller, businessId);
    const draft = await tenant.getDraft();
    if (!draft) return { site: ownerView(record, businessId), draft: null, html: null, issues: [] };
    const rebuilt = rebuildFromDraft(businessId, draft, now());
    return { site: ownerView(record, businessId), draft: rebuilt.draft, html: rebuilt.html, issues: issuesOf(rebuilt.issues), canUndo: await canUndo(tenant) };
  }

  /* ── 3. building and editing ── */

  async function generate(caller: Caller, input: { businessId: string; facts: IntakeFacts }): Promise<DraftResponse> {
    const { record, tenant } = await requireOwner(caller, input.businessId);
    await limiter.enforceAsync(
      [
        [`gen:b:${input.businessId}`, POLICIES.generateBusiness],
        [`gen:ip:${caller.ip}`, POLICIES.generateIp],
        ["gen:global", POLICIES.generateGlobal],
      ],
      "You've built a few drafts already. Please try again in a while.",
    );
    await assertUploadsExist(tenant, input.facts);
    const result = await audited({ feature: "website", businessId: input.businessId }, () =>
      generateSite(
        { client: deps.ai(), now, requestId: `g-${Math.random().toString(36).slice(2, 8)}`, ...(deps.log ? { log: deps.log } : {}) },
        { businessId: input.businessId, facts: input.facts },
      ),
    );
    await remember(tenant, await tenant.getDraft(), result.draft);
    await tenant.putDraft(result.draft);
    return {
      canUndo: await canUndo(tenant),
      status: result.status,
      draft: result.draft,
      html: result.html,
      issues: issuesOf(result.issues),
      criticReasons: result.criticReasons,
      reviewed: result.reviewed,
      fixRounds: result.fixRounds,
      site: ownerView(record, input.businessId),
    };
  }

  async function regenerate(
    caller: Caller,
    input: { businessId: string; section: RegenerableSection; note?: string | undefined },
  ): Promise<DraftResponse> {
    const { record, tenant } = await requireOwner(caller, input.businessId);
    await limiter.enforceAsync([
      [`regen:b:${input.businessId}`, POLICIES.regenerateBusiness],
      [`regen:ip:${caller.ip}`, POLICIES.regenerateIp],
      ["gen:global", POLICIES.generateGlobal],
    ]);
    const draft = await tenant.getDraft();
    if (!draft) throw new HttpError(409, "CONFLICT", "Build a draft first.");
    const out = await audited({ feature: "website-section", businessId: input.businessId }, () => regenerateDraftSection(
      { client: deps.ai(), now, ...(deps.log ? { log: deps.log } : {}) },
      { businessId: input.businessId, draft, section: input.section, ...(input.note ? { note: input.note } : {}) },
    ));
    await remember(tenant, draft, out.draft);
    await tenant.putDraft(out.draft);
    return {
      canUndo: await canUndo(tenant),
      status: hasErrors(out.issues) ? "needs_owner" : "ok",
      draft: out.draft,
      html: out.html,
      issues: issuesOf(out.issues),
      site: ownerView(record, input.businessId),
    };
  }

  /** Saves the owner's edits. No AI: the page is rebuilt and checked from the structured data. */
  async function save(
    caller: Caller,
    input: { businessId: string; facts?: IntakeFacts | undefined; copy?: SiteCopy | undefined },
  ): Promise<DraftResponse> {
    const { record, tenant } = await requireOwner(caller, input.businessId);
    await limiter.enforceAsync([[`save:b:${input.businessId}`, POLICIES.save]]);
    const draft = await tenant.getDraft();
    if (!draft) throw new HttpError(409, "CONFLICT", "Build a draft first.");
    const facts = input.facts ?? draft.facts;
    if (input.facts) await assertUploadsExist(tenant, facts);
    const copy = cleanCopy(input.copy ?? draft.copy, facts);
    const rebuilt = rebuildFromDraft(input.businessId, { ...draft, facts, copy }, now());
    await remember(tenant, draft, rebuilt.draft);
    await tenant.putDraft(rebuilt.draft);
    return {
      canUndo: await canUndo(tenant),
      status: hasErrors(rebuilt.issues) ? "needs_owner" : "ok",
      draft: rebuilt.draft,
      html: rebuilt.html,
      issues: issuesOf(rebuilt.issues),
      site: ownerView(record, input.businessId),
    };
  }

  /** Brings back the draft as it was before the last change. Undoing again brings the change back. No AI. */
  async function undo(caller: Caller, input: { businessId: string }): Promise<DraftResponse> {
    const { record, tenant } = await requireOwner(caller, input.businessId);
    await limiter.enforceAsync([[`save:b:${input.businessId}`, POLICIES.save]]);
    const [current, previous] = await Promise.all([tenant.getDraft(), tenant.getPreviousDraft()]);
    if (!current || !previous) throw new HttpError(409, "CONFLICT", "There’s nothing to undo.");
    await assertUploadsExist(tenant, previous.facts);
    const rebuilt = rebuildFromDraft(input.businessId, previous, now());
    await tenant.putPreviousDraft(current);
    await tenant.putDraft(rebuilt.draft);
    return {
      canUndo: true,
      status: hasErrors(rebuilt.issues) ? "needs_owner" : "ok",
      draft: rebuilt.draft,
      html: rebuilt.html,
      issues: issuesOf(rebuilt.issues),
      site: ownerView(record, input.businessId),
    };
  }

  /* ── 4. publishing ── */

  async function publish(caller: Caller, input: { businessId: string }): Promise<{ site: OwnerSiteView; url: string }> {
    const { record, tenant } = await requireOwner(caller, input.businessId);
    if (awaitsReview(record, deps.claimReview ?? false)) {
      throw new HttpError(403, "REVIEW_PENDING", "Your claim is waiting for review. You can keep editing; publishing unlocks once it’s approved.");
    }
    await limiter.enforceAsync([[`publish:b:${input.businessId}`, POLICIES.publish]]);
    const draft = await tenant.getDraft();
    if (!draft) throw new HttpError(409, "CONFLICT", "Build a draft first.");
    await assertUploadsExist(tenant, draft.facts);

    const page = buildPage({ businessId: input.businessId, facts: draft.facts, copy: draft.copy, plan: draft.plan, indexable: true });
    if (hasErrors(page.issues)) {
      throw new HttpError(
        422,
        "CHECKS_FAILED",
        "This page can't be published yet. Fix the problems listed and try again.",
        { fields: page.issues.filter((i) => i.severity === "error").slice(0, ISSUE_LIMIT).map((i) => ({ path: i.code, message: i.message })) },
      );
    }

    let slug = record.siteSlug;
    if (!slug) {
      const taken = new Set((await store.list()).map((r) => r.siteSlug).filter(Boolean) as string[]);
      slug = makeSlug(draft.facts.businessName, (s) => taken.has(s), deps.random);
    }
    const htmlPath = await tenant.putHtml(slug, page.html);
    const stamp = now().toISOString();
    // An owner bringing back a website they took down passes through "claimed" again.
    await tenant.update((r) =>
      r.siteStatus === "taken_down" && r.takenDownReason !== "moderation" && r.claimedBy ? { ...r, siteStatus: "claimed" } : r,
    );
    const updated = await tenant.update((r) => ({
      ...r,
      siteStatus: "published",
      siteSlug: slug,
      siteHtmlPath: htmlPath,
      websiteUrl: `/b/${slug}`,
      publishedAt: r.publishedAt ?? stamp,
      takenDownAt: null,
      takenDownReason: null,
    }));
    return { site: ownerView(updated, input.businessId), url: `/b/${slug}` };
  }

  async function takedownRecord(
    businessId: string,
    reason: "owner" | "opt_out" | "moderation",
    extra: Partial<SiteRecord> = {},
    update: Tenant["update"] = (change) => store.update(businessId, change),
  ) {
    const record = await update((r) => ({
      ...r,
      siteStatus: "taken_down",
      websiteUrl: null,
      siteHtmlPath: null,
      takenDownAt: now().toISOString(),
      takenDownReason: reason,
      ...extra,
    }));
    if (record.siteSlug) await store.removeHtml(record.siteSlug);
    return record;
  }

  async function takedown(caller: Caller, input: { businessId: string }): Promise<{ session: OwnerSession; site: OwnerSiteView }> {
    const { tenant } = await requireOwner(caller, input.businessId);
    await limiter.enforceAsync([[`publish:b:${input.businessId}`, POLICIES.publish]]);
    const record = await takedownRecord(input.businessId, "owner", {}, tenant.update);
    return { session: caller.session, site: ownerView(record, input.businessId) };
  }

  /** Public opt-out link on an unclaimed draft. Anyone can file it; only an unclaimed draft is affected. */
  async function optOut(caller: Caller, input: { slug: string }): Promise<void> {
    await limiter.enforceAsync([[`optout:ip:${caller.ip}`, POLICIES.optOutIp]]);
    const record = await store.getBySlug(input.slug);
    if (record?.siteStatus === "draft") await takedownRecord(record.businessId, "opt_out", { optOut: true });
    // Same answer whether or not anything changed: this endpoint reveals nothing.
  }

  /* ── 5. uploads ── */

  async function upload(
    caller: Caller,
    input: { businessId: string; bytes: Uint8Array; claimedType: string | undefined },
  ): Promise<{ id: string; url: string }> {
    const { tenant } = await requireOwner(caller, input.businessId);
    await limiter.enforceAsync([[`upload:b:${input.businessId}`, POLICIES.upload]]);
    const ext = validateImage(input.bytes, input.claimedType);
    const draft = await tenant.getDraft();
    const used = new Set([...(draft?.facts.photos.map((p) => p.id) ?? []), ...(draft?.facts.logo ? [draft.facts.logo.id] : [])]);
    if (used.size >= MAX_ASSETS_PER_BUSINESS) {
      throw new HttpError(409, "CONFLICT", `You can keep up to ${MAX_ASSETS_PER_BUSINESS} photos.`);
    }
    const id = await tenant.putAsset(Buffer.from(input.bytes), ext);
    return { id, url: assetUrlFor(input.businessId, id) };
  }

  /* ── 6. serving ── */

  /**
   * What /b/<slug> should answer. Published pages are served as saved. An
   * unclaimed draft is served with a visible label and an opt-out link, and is
   * never indexable. Taken-down pages answer 410. Everything else is 404.
   */
  async function servePage(slug: string): Promise<{ status: 200 | 404 | 410; html?: string; indexable: boolean; businessId?: string }> {
    const record = await store.getBySlug(slug);
    if (!record) return { status: 404, indexable: false };
    if (record.siteStatus === "taken_down") return { status: 410, indexable: false };
    if (record.siteStatus !== "published" && record.siteStatus !== "draft") return { status: 404, indexable: false };
    const html = await store.getHtml(slug);
    if (!html) return { status: 404, indexable: false };
    if (record.siteStatus === "published") return { status: 200, html, indexable: true, businessId: record.businessId };
    return { status: 200, html: injectDraftBanner(html, record), indexable: false };
  }

  /** Site records for many businesses, to lay over search results. */
  async function records(ids: string[]) {
    return store.getMany(ids.filter((id) => /^[A-Za-z0-9_-]{1,128}$/.test(id)));
  }

  /** An uploaded photo, for the public asset route. */
  async function asset(businessId: string, file: string): Promise<{ bytes: Buffer; mime: string } | null> {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(businessId)) return null;
    const bytes = await store.getAsset(businessId, file);
    const mime = mimeForExtension(file.split(".").pop() ?? "");
    return bytes && mime ? { bytes, mime } : null;
  }

  return { records, asset, requestCode, confirmCode, getState, generate, regenerate, save, undo, publish, takedown, optOut, upload, servePage, revoke: revokeBusiness, ownerView };
}

export type SitesService = ReturnType<typeof createSitesService>;

export const BANNER_SLOT = '<div id="essex-banner-slot"></div>';

/** The label shown on a draft nobody has claimed. Plain markup, no scripts, all values escaped. */
export function injectDraftBanner(html: string, record: SiteRecord): string {
  const slug = escapeHtml(record.siteSlug ?? "");
  const banner =
    `<div id="essex-banner-slot" class="draft-banner" role="note">` +
    `<strong>Unclaimed draft.</strong> This page was made for this business and has not been reviewed by its owner. ` +
    `<a href="/build/${escapeHtml(record.businessId)}">Is this your business? Claim it</a> · ` +
    `<a href="/b/${slug}/opt-out">Remove this page</a>` +
    `</div>`;
  return html.includes(BANNER_SLOT) ? html.replace(BANNER_SLOT, banner) : html;
}

export type { SiteDraft };
