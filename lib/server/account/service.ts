/**
 * The "User Screen": sign up or sign in with any email and a one-time code (or
 * with Google). A business owner sees their own businesses and nobody else's.
 *
 * Plain inputs and plain data with dependencies injected, so it is tested
 * without HTTP. The rules enforced here:
 *  - the answer to "send me a code" never depends on whether the email is known here
 *  - mail to addresses not seen before has a daily ceiling for everyone together
 *  - a first sign-in, by code or Google, makes a user; they are an owner only of businesses registered to that verified email
 *  - every read and write is filtered by the session against the current records, and works
 *    on one business only; naming any other is "not found", and logged
 *  - the first successful sign-in activates the owner's businesses, or nothing at all
 *  - moving to a new email needs a recent sign-in and a code sent to the new address
 *  - auth events are logged, codes and raw addresses never are
 */
import {
  CODE_SENT_MESSAGE,
  RECENT_SIGN_IN_MINUTES,
  RESEND_COOLDOWN_SECONDS,
  type AccountBusiness,
  type AccountView,
  type EmailChangeResponse,
  type RequestCodeResponse,
} from "../../account/api.ts";
import { PROMOTION_LIMITS, type Promotion, type PromotionInput, type SiteRecord } from "../../sites/schemas.ts";
import type { Offer } from "../../types.ts";
import { codeEmail, emailChangedNotice } from "../mail/code-email.ts";
import type { GoogleIdentity } from "../auth/google.ts";
import { MailError, type Mailer } from "../mail/mailer.ts";
import { activateOwner } from "../sites/activation.ts";
import { HttpError } from "../sites/http.ts";
import { POLICIES, type Limiter, type Policy } from "../sites/limits.ts";
import { normalizeContact, OTP_TTL_SECONDS, type CodeCheck, type NormalizedContact, type OtpService } from "../sites/otp.ts";
import type { SiteStore } from "../sites/store.ts";
import { INSIGHT_DAYS, type Insights } from "./insights.ts";
import { awaitsReview, isRegisteredTo } from "./ownership.ts";
import { dayInNewJersey, endOfDayInNewJersey, isRunning, newPromotionId } from "./promotions.ts";
import type { AccountSession, AccountSessions, SignInMethod } from "./session.ts";
import { activeBusiness, ownedBy } from "./tenant.ts";
import type { Users, UserAccount } from "./users.ts";

export interface AccountDeps {
  store: SiteStore;
  limiter: Limiter;
  /** Its own instance, so account codes and listing-claim codes can never stand in for each other. */
  otp: OtpService;
  sessions: AccountSessions;
  users: Users;
  /** Null when no email provider is set up (production only). */
  mailer: Mailer | null;
  /** The directory listing behind a business id, for its name and promotions. */
  listing?: (businessId: string) => Promise<{ name: string; offers: Offer[] }>;
  /** Echo codes in the response (development and tests only). */
  otpDevEcho?: boolean;
  /** True when claims need an operator's approval before anything new goes public. */
  claimReview?: boolean;
  insights?: Insights;
  /** Analytics data follows the owner to a new email. */
  analytics?: { reassign: (businessId: string, from: string, to: string) => Promise<void> };
  /** A name for a business that has neither a website draft nor a directory listing. */
  fallbackName?: (businessId: string) => Promise<string | null>;
  now?: () => number;
  log?: (line: string) => void;
}

export interface AccountCaller {
  ip: string;
}

const SCOPE = "account";
/** Codes for moving an account are tied to the account that asked, so nobody else can use them. */
const changeScope = (contactHash: string) => `email-change:${contactHash}`;
/** Ended promotions an owner can still see and bring back. */
const KEPT_PROMOTIONS = 10;

const notSignedIn = () => new HttpError(401, "UNAUTHORIZED", "You're not signed in.");
/** One answer for "not yours" and "doesn't exist". */
const notYours = () => new HttpError(404, "NOT_FOUND", "That business isn't in your account.");

/** The client address comes from a header, so only address characters may reach a log line. */
const safeIp = (ip: string) => (/^[0-9A-Fa-f:.]{2,45}$/.test(ip) || ip === "local" ? ip : "invalid");

export function createAccountService(deps: AccountDeps) {
  const { store, limiter, otp, sessions, users } = deps;
  const now = deps.now ?? Date.now;

  /** `who` is a short fingerprint of the email: enough to follow one account through the log. */
  function audit(event: string, contactHash: string, caller: AccountCaller, extra = "") {
    deps.log?.(`[auth] event=${event} who=${contactHash.slice(0, 12)} ip=${safeIp(caller.ip)}${extra ? ` ${extra}` : ""}`);
  }

  async function limit(contactHash: string, caller: AccountCaller, action: "send" | "verify" | "edit" | "change", pairs: [string, Policy][], message: string) {
    try {
      await limiter.enforceAsync(pairs, message);
    } catch (err) {
      if (err instanceof HttpError && err.code === "RATE_LIMITED") audit("rate_limited", contactHash, caller, `action=${action}`);
      throw err;
    }
  }

  function identify(email: string) {
    const contact = normalizeContact(email);
    return { contact, hash: otp.contactHash(contact) };
  }

  /** The tenant scope: every business read in this service goes through here. */
  const recordsFor = (contactHash: string) => ownedBy(store, contactHash);

  /** An email we've met: a business is registered to it, or it already has an account. */
  const isKnown = async (hash: string) => (await recordsFor(hash)).length > 0 || Boolean(await users.byEmail(hash));

  const nameOf = async (record: SiteRecord) =>
    (await store.getDraft(record.businessId))?.facts.businessName ??
    (deps.listing ? (await deps.listing(record.businessId).catch(() => null))?.name : undefined) ??
    ((await deps.fallbackName?.(record.businessId)) || "Your business");

  async function describe(record: SiteRecord): Promise<AccountBusiness> {
    const [draft, listing, insights] = await Promise.all([
      store.getDraft(record.businessId),
      deps.listing ? deps.listing(record.businessId).catch(() => null) : null,
      deps.insights ? deps.insights.summary(record.businessId) : { days: INSIGHT_DAYS, listingViews: 0, websiteViews: 0 },
    ]);
    return {
      businessId: record.businessId,
      name: draft?.facts.businessName ?? listing?.name ?? ((await deps.fallbackName?.(record.businessId)) || "Your business"),
      status: record.siteStatus,
      websiteStatus: record.siteStatus === "published" ? "published" : draft ? "draft" : record.websiteStatus,
      siteUrl: record.siteStatus === "published" && record.siteSlug ? `/b/${record.siteSlug}` : null,
      verifiedAt: record.claimVerifiedAt!,
      publishedAt: record.publishedAt,
      listed: listing !== null,
      offers: (listing?.offers ?? [])
        .filter((offer) => !offer.fromOwner)
        .map(({ title, description, expiresAt, code }) => ({ title, description, expiresAt, ...(code ? { code } : {}) })),
      promotions: record.promotions.map((p) => ({ ...p, running: isRunning(p, now()) })),
      awaitingReview: awaitsReview(record, deps.claimReview ?? false),
      insights,
    };
  }

  async function view(session: AccountSession): Promise<AccountView> {
    const records = await recordsFor(session.contactHash);
    const active = activeBusiness(records, session.active);
    return {
      email: session.email,
      name: session.name,
      role: records.length ? "owner" : "user",
      plan: "free",
      choices: await Promise.all(records.map(async (r) => ({ businessId: r.businessId, name: await nameOf(r) }))),
      businesses: active ? [await describe(active)] : [],
      confirmByCode: session.method === "google_unconfirmed",
      sessionExpiresAt: new Date(session.expiresAt).toISOString(),
    };
  }

  /**
   * Issues a code and says the same thing whoever asked. `deliver` does the
   * mailing, and the route runs it after the response has gone, so neither the
   * body nor the timing shows whether the email is registered.
   */
  async function requestCode(caller: AccountCaller, input: { email: string }): Promise<{ body: RequestCodeResponse; deliver: () => Promise<void> }> {
    const mailer = deps.mailer;
    if (!mailer) throw new HttpError(503, "UPSTREAM_ERROR", "Sign-in email isn't set up yet. Please try again later.");
    const { contact, hash } = identify(input.email);
    await limit(
      hash,
      caller,
      "send",
      [
        [`acct:send:ip:${caller.ip}`, POLICIES.accountSendIp],
        [`acct:send:cooldown:${hash}`, POLICIES.accountSendCooldown],
        [`acct:send:hour:${hash}`, POLICIES.accountSendEmail],
        [`acct:send:day:${hash}`, POLICIES.accountSendEmailDaily],
      ],
      "Please wait before asking for another code.",
    );
    const { code, expiresInSeconds } = otp.issue(SCOPE, contact);
    const known = await isKnown(hash);
    audit("code_requested", hash, caller, `known=${known ? "yes" : "no"}`);

    return {
      body: {
        message: CODE_SENT_MESSAGE,
        expiresInSeconds,
        resendInSeconds: RESEND_COOLDOWN_SECONDS,
        ...(deps.otpDevEcho ? { devCode: code } : {}),
      },
      async deliver() {
        // Past the ceiling, new addresses get no mail; people we know still do.
        if (!known && !(await limiter.checkAsync("acct:signup:all", POLICIES.accountSignupGlobal)).ok) {
          audit("signup_capped", hash, caller);
          return;
        }
        try {
          await mailer.send(codeEmail(contact.value, code, OTP_TTL_SECONDS / 60));
          audit("code_sent", hash, caller, `provider=${mailer.provider}`);
        } catch (err) {
          audit("code_send_failed", hash, caller, `provider=${mailer.provider} reason=${err instanceof MailError ? err.reason : "unknown"}`);
        }
      },
    };
  }

  /** Throws, and logs, unless the guess was right. */
  function requireRightCode(result: CodeCheck, who: string, caller: AccountCaller): void {
    if (result.status === "wrong") {
      audit("verify_failed", who, caller, "reason=wrong_code");
      const left = result.attemptsLeft;
      throw new HttpError(400, "CODE_INCORRECT", `That code isn't right. ${left} ${left === 1 ? "try" : "tries"} left.`);
    }
    if (result.status === "locked") {
      audit(result.justNow ? "lockout" : "verify_failed", who, caller, result.justNow ? "" : "reason=locked");
      throw new HttpError(400, "CODE_LOCKED", "Too many wrong tries, so that code is locked. Request a new one.");
    }
    if (result.status === "expired") {
      audit("verify_failed", who, caller, "reason=expired_or_used");
      throw new HttpError(400, "CODE_EXPIRED", "That code has expired or was already used. Request a new one.");
    }
  }

  async function verifyCode(
    caller: AccountCaller,
    input: { email: string; code: string },
    previousToken?: string | null,
  ): Promise<{ token: string; account: AccountView }> {
    const { contact, hash } = identify(input.email);
    await limit(
      hash,
      caller,
      "verify",
      [
        [`acct:verify:ip:${caller.ip}`, POLICIES.accountVerifyIp],
        [`acct:verify:email:${hash}`, POLICIES.accountVerifyEmail],
      ],
      "Too many attempts. Please wait a while and try again.",
    );

    requireRightCode(otp.check(SCOPE, contact, input.code), hash, caller);
    // The right code proves the inbox: sign in, making the account if this is the first time.
    const user = await users.signInByCode(hash);
    const out = await startSession(caller, { ownerKey: hash, email: contact.value, user, method: "code" }, previousToken);
    audit("verify_ok", hash, caller);
    return out;
  }

  /**
   * A session for someone whose identity has just been proved. Whether they are
   * an owner is decided here, from the records, and an owner's first sign-in
   * activates their businesses, or the sign-in fails and leaves nothing behind.
   */
  async function startSession(
    caller: AccountCaller,
    who: { ownerKey: string; email: string; user: UserAccount; method: SignInMethod; choose?: string },
    previousToken: string | null | undefined,
  ): Promise<{ token: string; account: AccountView }> {
    const owned = await recordsFor(who.ownerKey);
    const token = await sessions.create({
      contactHash: who.ownerKey,
      email: who.email,
      name: who.user.name,
      method: who.method,
      owner: owned.length > 0,
      active: activeBusiness(owned, who.choose)?.businessId,
    });
    let account: AccountView;
    try {
      const session = await sessions.get(token);
      if (!session) throw new HttpError(500, "UPSTREAM_ERROR", "Something went wrong. Please try again.");
      account = await view(session);
      // Last, so nothing is marked unless everything else worked. If marking fails, the sign-in fails.
      if (owned.length) {
        await activateOwner(store, who.ownerKey, owned.map((r) => r.businessId), (r) => isRegisteredTo(r, who.ownerKey), new Date(now()).toISOString());
      }
    } catch (err) {
      await sessions.destroy(token);
      audit("verify_failed", who.ownerKey, caller, "reason=server_error");
      throw err;
    }
    await sessions.destroy(previousToken);
    return { token, account };
  }

  /**
   * "Continue with Google", after the ID token has passed every check. The
   * first time makes a user account; matching a registered business email makes
   * that session an owner's.
   */
  async function signInWithGoogle(
    caller: AccountCaller,
    identity: GoogleIdentity,
    previousToken?: string | null,
  ): Promise<{ token: string; account: AccountView }> {
    const { contact, hash } = identify(identity.email);
    await limit(hash, caller, "verify", [[`acct:google:ip:${caller.ip}`, POLICIES.googleSignInIp]], "Too many attempts. Please wait a while and try again.");
    const link = await users.signInByGoogle({ sub: identity.sub, emailHash: hash, name: identity.name, authoritative: identity.authoritative });
    if (!link.ok) {
      audit("google_refused", hash, caller, "reason=email_held_by_another_google_account");
      throw new HttpError(409, "CONFLICT", "Please sign in with an email code instead.");
    }
    if (link.replaced) await sessions.destroyAll(hash);
    // A mailbox Google doesn't run gets a key that matches no business until a code confirms it.
    const ownerKey = identity.authoritative ? hash : otp.contactHash({ channel: "email", value: `unconfirmed ${contact.value}`, masked: "" });
    const method = identity.authoritative ? "google" : "google_unconfirmed";
    const out = await startSession(caller, { ownerKey, email: contact.value, user: link.account, method }, previousToken);
    audit("google_ok", hash, caller, `role=${out.account.role}${identity.authoritative ? "" : " unconfirmed=yes"}`);
    return out;
  }

  /** Claiming a listing proves the inbox just as a sign-in does, so it starts a session on that business. */
  async function startClaimSession(
    caller: AccountCaller,
    input: { email: string; businessId: string },
    previousToken?: string | null,
  ): Promise<{ token: string; account: AccountView }> {
    const { contact, hash } = identify(input.email);
    const user = await users.signInByCode(hash);
    const out = await startSession(caller, { ownerKey: hash, email: contact.value, user, method: "code", choose: input.businessId }, previousToken);
    audit("claim_session", hash, caller);
    return out;
  }

  /**
   * The session behind a token, if it is still good. One that had a business and
   * has lost the last one (its listing email changed) is ended on the spot.
   */
  async function live(caller: AccountCaller, token: string | null | undefined): Promise<{ session: AccountSession; records: SiteRecord[] } | null> {
    const session = await sessions.get(token);
    if (!session) return null;
    const records = await recordsFor(session.contactHash);
    if (records.length === 0 && session.owner) {
      await sessions.destroy(token);
      audit("session_revoked", session.contactHash, caller, "reason=no_business");
      return null;
    }
    if (records.length && !session.owner) await sessions.markOwner(token);
    return { session, records };
  }

  /** The signed-in person's account, or null. */
  async function current(caller: AccountCaller, token: string | null | undefined): Promise<AccountView | null> {
    const found = await live(caller, token);
    return found ? view(found.session) : null;
  }

  /** Just the name and role, for the header. */
  async function whoAmI(caller: AccountCaller, token: string | null | undefined): Promise<{ name: string; role: "owner" | "user" } | null> {
    const found = await live(caller, token);
    return found ? { name: found.session.name ?? found.session.email, role: found.records.length ? "owner" : "user" } : null;
  }

  async function logout(caller: AccountCaller, token: string | null | undefined): Promise<void> {
    const session = await sessions.get(token);
    await sessions.destroy(token);
    if (session) audit("logout", session.contactHash, caller);
  }

  /* ── changes a signed-in owner can make ── */

  /** The signed-in person and their businesses, or a refusal. Users have none, so nothing here exists for them. */
  async function requireOwnerSession(caller: AccountCaller, token: string | null | undefined): Promise<{ session: AccountSession; records: SiteRecord[] }> {
    const found = await live(caller, token);
    if (!found) throw notSignedIn();
    if (found.records.length === 0) {
      audit("denied", found.session.contactHash, caller, "reason=not_an_owner");
      throw notYours();
    }
    return found;
  }

  /** Logged, and answered exactly like a business that doesn't exist. */
  function crossTenant(session: AccountSession, caller: AccountCaller, requested: string): HttpError {
    audit("denied", session.contactHash, caller, `reason=other_business business=${requested}`);
    return notYours();
  }

  /**
   * The business this session is working on, with permission to change it. An id
   * in the request is never used to pick one: it is only checked, so a request
   * for any other business (or from a tab left on another) changes nothing.
   */
  async function forChange(caller: AccountCaller, token: string | null | undefined, requested: string): Promise<{ session: AccountSession; businessId: string }> {
    const { session, records } = await requireOwnerSession(caller, token);
    if (!records.some((r) => r.businessId === requested)) throw crossTenant(session, caller, requested);
    const active = activeBusiness(records, session.active);
    if (!active) throw new HttpError(409, "CHOOSE_BUSINESS", "Choose a business first.");
    if (active.businessId !== requested) throw crossTenant(session, caller, requested);
    await limit(session.contactHash, caller, "edit", [[`acct:edit:${session.contactHash}`, POLICIES.accountEdit]], "Too many changes. Please wait a while.");
    return { session, businessId: active.businessId };
  }

  /** The chooser: an owner of several picks one of their own. */
  async function chooseBusiness(caller: AccountCaller, token: string | null | undefined, input: { businessId: string }): Promise<AccountView> {
    const { session, records } = await requireOwnerSession(caller, token);
    await limit(session.contactHash, caller, "edit", [[`acct:choose:${session.contactHash}`, POLICIES.accountEdit]], "Too many changes. Please wait a while.");
    const mine = records.find((r) => r.businessId === input.businessId);
    if (!mine) throw crossTenant(session, caller, input.businessId);
    await sessions.setActive(token, mine.businessId);
    return view({ ...session, active: mine.businessId });
  }

  /** The record is checked again inside the write, in case the claim changed in between. */
  const changeOwned = (session: AccountSession, businessId: string, change: (r: SiteRecord) => SiteRecord) =>
    store.update(businessId, (r) => {
      if (!isRegisteredTo(r, session.contactHash)) throw notYours();
      return change(r);
    });

  const accountAfter = (session: AccountSession) => view(session);

  async function savePromotion(caller: AccountCaller, token: string | null | undefined, input: PromotionInput): Promise<AccountView> {
    const { session, businessId } = await forChange(caller, token, input.businessId);
    const expiresAt = endOfDayInNewJersey(input.endsOn);
    const latest = dayInNewJersey(new Date(now() + PROMOTION_LIMITS.daysAhead * 86_400_000));
    if (!expiresAt || input.endsOn < dayInNewJersey(new Date(now())) || input.endsOn > latest) {
      const message = "Pick a last day between today and a year from now.";
      throw new HttpError(422, "VALIDATION_FAILED", message, { fields: [{ path: "endsOn", message }] });
    }
    const next: Promotion = {
      id: input.id ?? newPromotionId(),
      title: input.title,
      description: input.description,
      ...(input.code ? { code: input.code } : {}),
      endsOn: input.endsOn,
      expiresAt,
    };
    await changeOwned(session, businessId, (r) => {
      if (input.id && !r.promotions.some((p) => p.id === input.id)) throw new HttpError(404, "NOT_FOUND", "That promotion no longer exists.");
      const others = r.promotions.filter((p) => p.id !== next.id);
      if (others.filter((p) => isRunning(p, now())).length >= PROMOTION_LIMITS.perBusiness) {
        throw new HttpError(409, "CONFLICT", `You can run ${PROMOTION_LIMITS.perBusiness} promotions at once. Remove one first.`);
      }
      const all = input.id ? r.promotions.map((p) => (p.id === next.id ? next : p)) : [...r.promotions, next];
      // The oldest ended ones make way, so the record stays small.
      let spare = all.length - KEPT_PROMOTIONS;
      return { ...r, promotions: all.filter((p) => isRunning(p, now()) || spare-- <= 0) };
    });
    audit("promotion_saved", session.contactHash, caller);
    return accountAfter(session);
  }

  async function removePromotion(caller: AccountCaller, token: string | null | undefined, input: { businessId: string; id: string }): Promise<AccountView> {
    const { session, businessId } = await forChange(caller, token, input.businessId);
    await changeOwned(session, businessId, (r) => ({ ...r, promotions: r.promotions.filter((p) => p.id !== input.id) }));
    audit("promotion_removed", session.contactHash, caller);
    return accountAfter(session);
  }

  /* ── moving the account to another email ── */

  /** A stolen, older session must not be enough to take the account away for good. */
  async function recentSession(caller: AccountCaller, token: string | null | undefined): Promise<AccountSession> {
    const { session } = await requireOwnerSession(caller, token);
    if (now() - session.createdAt > RECENT_SIGN_IN_MINUTES * 60_000) {
      throw new HttpError(403, "REAUTH_REQUIRED", "For your security, sign out and sign in again before changing your email.");
    }
    return session;
  }

  function newIdentity(session: AccountSession, email: string): { contact: NormalizedContact; hash: string } {
    const next = identify(email);
    if (next.hash === session.contactHash) {
      throw new HttpError(422, "VALIDATION_FAILED", "That's already your owner email.");
    }
    return next;
  }

  /** Sends a code to the new address, to prove the owner controls it. */
  async function requestEmailChange(caller: AccountCaller, token: string | null | undefined, input: { email: string }): Promise<EmailChangeResponse> {
    const mailer = deps.mailer;
    if (!mailer) throw new HttpError(503, "UPSTREAM_ERROR", "Sign-in email isn't set up yet. Please try again later.");
    const session = await recentSession(caller, token);
    const { contact, hash } = newIdentity(session, input.email);
    await limit(
      session.contactHash,
      caller,
      "change",
      [
        [`acct:send:ip:${caller.ip}`, POLICIES.accountSendIp],
        [`acct:change:${session.contactHash}`, POLICIES.accountEmailChange],
        [`acct:send:cooldown:${hash}`, POLICIES.accountSendCooldown],
        [`acct:send:hour:${hash}`, POLICIES.accountSendEmail],
        [`acct:send:day:${hash}`, POLICIES.accountSendEmailDaily],
      ],
      "Please wait before asking for another code.",
    );
    const { code, expiresInSeconds } = otp.issue(changeScope(session.contactHash), contact);
    try {
      await mailer.send(codeEmail(contact.value, code, OTP_TTL_SECONDS / 60, "email change"));
    } catch (err) {
      audit("code_send_failed", session.contactHash, caller, `provider=${mailer.provider} reason=${err instanceof MailError ? err.reason : "unknown"}`);
      throw new HttpError(502, "UPSTREAM_ERROR", "We couldn't send the code. Please try again in a minute.");
    }
    audit("email_change_requested", session.contactHash, caller, `to=${hash.slice(0, 12)}`);
    return { expiresInSeconds, resendInSeconds: RESEND_COOLDOWN_SECONDS, ...(deps.otpDevEcho ? { devCode: code } : {}) };
  }

  /**
   * Moves every business of this account to the new email, ends all of the old
   * email's sessions and starts one for the new. `notify` tells the old address.
   */
  async function confirmEmailChange(
    caller: AccountCaller,
    token: string | null | undefined,
    input: { email: string; code: string },
  ): Promise<{ token: string; account: AccountView; notify: () => Promise<void> }> {
    const session = await recentSession(caller, token);
    const { contact, hash } = newIdentity(session, input.email);
    await limit(
      session.contactHash,
      caller,
      "verify",
      [
        [`acct:verify:ip:${caller.ip}`, POLICIES.accountVerifyIp],
        [`acct:verify:email:${session.contactHash}`, POLICIES.accountVerifyEmail],
      ],
      "Too many attempts. Please wait a while and try again.",
    );
    requireRightCode(otp.check(changeScope(session.contactHash), contact, input.code), session.contactHash, caller);

    const owned = await recordsFor(session.contactHash);
    if (owned.length === 0) throw notSignedIn();
    const claimedBy = { channel: "email" as const, masked: contact.masked, contactHash: hash, matchesRecord: false };
    for (const record of owned) {
      await changeOwned(session, record.businessId, (r) => ({ ...r, claimedBy }));
      await deps.analytics?.reassign(record.businessId, session.contactHash, hash);
    }
    // The old address loses everything at once, in every browser.
    await sessions.destroyAll(session.contactHash);
    const user = await users.signInByCode(hash);
    const nextToken = await sessions.create({ contactHash: hash, email: contact.value, name: user.name, active: session.active });
    const next = await sessions.get(nextToken);
    if (!next) throw new HttpError(500, "UPSTREAM_ERROR", "Something went wrong. Please try again.");
    audit("email_changed", session.contactHash, caller, `to=${hash.slice(0, 12)}`);
    return {
      token: nextToken,
      account: await accountAfter(next),
      async notify() {
        try {
          await deps.mailer?.send(emailChangedNotice(session.email));
        } catch (err) {
          audit("notice_send_failed", session.contactHash, caller, `reason=${err instanceof MailError ? err.reason : "unknown"}`);
        }
      },
    };
  }

  return {
    requestCode,
    verifyCode,
    signInWithGoogle,
    startClaimSession,
    current,
    whoAmI,
    chooseBusiness,
    logout,
    savePromotion,
    removePromotion,
    requestEmailChange,
    confirmEmailChange,
  };
}

export type AccountService = ReturnType<typeof createAccountService>;
