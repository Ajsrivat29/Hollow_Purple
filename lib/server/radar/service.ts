/**
 * Reply Radar: everything the /api/radar routes, the website's message form and
 * the morning run do.
 *
 * Messages come in from the owner's published website (if they switched the form
 * on), from what they paste, and from their Gmail (if they connected it). The
 * orchestrator (lib/server/ai/radar.ts) sorts them and drafts replies. Nothing
 * is ever sent except by `send`, which only a signed-in owner's own tap on that
 * one reply reaches.
 *
 * The business always comes from the signed-in session, through the same door
 * as Owner Analytics, and messages live in that business's own folder. Log lines
 * carry events, counts and ids; never a message, a reply, an address or a token.
 *
 * Plain inputs and plain data with dependencies injected, so it is tested
 * without HTTP.
 */
import { randomBytes } from "node:crypto";

import { noQuerySchema } from "../../analytics/types.ts";
import {
  FORM_MESSAGE_MAX,
  gmailConnectSchema,
  messageActionSchema,
  messageSchema,
  pasteSchema,
  removeMessageSchema,
  sendSchema,
  settingsSchema,
  styleRequestSchema,
  wipeSchema,
  type Counter,
  type Message,
  type MessageAction,
  type MessageView,
  type RadarBoard,
  type SendResponse,
  type SendWay,
  type StyleResponse,
} from "../../radar/types.ts";
import type { SiteRecord } from "../../sites/schemas.ts";
import { accept, createOwnerGate, notFound, notSignedIn, type GateCaller, type Input, type OwnerContext } from "../account/gate.ts";
import { awaitsReview, hasOwner, isRegisteredTo } from "../account/ownership.ts";
import { businessProfile, type PublicListing } from "../account/profile.ts";
import { createSealer } from "../account/seal.ts";
import type { AccountSessions } from "../account/session.ts";
import { audited } from "../ai/audit.ts";
import { AiUnavailableError, type AiClient } from "../ai/providers.ts";
import { RADAR_BATCH, RADAR_TIMING, runRadar } from "../ai/radar.ts";
import type { AnalyticsStore } from "../analytics/store.ts";
import { addDays, instantOf, localTime, todayIn, weekdayOf } from "../analytics/time.ts";
import type { Mailer, MailMessage } from "../mail/mailer.ts";
import { HttpError } from "../sites/http.ts";
import { POLICIES, type Limiter } from "../sites/limits.ts";
import type { SiteStore } from "../sites/store.ts";
import { editWarnings, learnStyle, traitsOf } from "./checks.ts";
import { DEMO_MESSAGES, demoTimes } from "./demo.ts";
import { GMAIL_SCOPE, GmailError, newGmailFlow, openGmailFlow, sealGmailFlow, type GmailClient } from "./gmail.ts";
import { asEmail, asPhone, cleanBody, cleanLine } from "./input.ts";
import { flagsOf, moneyOf, readable, rulesDraft, scoreOf, triageByRules, urgencyOf } from "./rules.ts";
import type { MessageRow, RadarFolder } from "./store.ts";

export interface RadarServiceDeps {
  store: SiteStore;
  analytics: AnalyticsStore;
  sessions: AccountSessions;
  limiter: Limiter;
  /** Null when no AI key is set up. */
  ai: () => AiClient | null;
  listing?: (businessId: string) => Promise<PublicListing>;
  /** Emails the owner's replies. Without a real one, replies go from the owner's own app. */
  mailer: Mailer | null;
  /** Null when reading Gmail isn't switched on. */
  gmail: GmailClient | null;
  secret: string;
  claimReview: boolean;
  /** The whole AI run's time allowance, if not the usual. */
  budgetMs?: number;
  now?: () => number;
  log?: (line: string) => void;
}

export interface FormResult {
  ok: boolean;
  status: number;
  message?: string;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A send that never reported back is offered again after this long. */
const SENDING_STALE_MS = 2 * 60_000;
const COUNTER_WINDOW_MS = 30 * DAY;
const DONE_SHOWN = 30;
/** New Gmail messages brought in per check. */
const GMAIL_PER_CHECK = 10;
const MORNING_FROM = 6;
const MORNING_TO = 12;

const newId = () => randomBytes(8).toString("hex");

const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The reply as it leaves. The stranger's own words are never echoed back out under our name. */
export function replyMail(to: string, text: string, business: string, replyTo: string): MailMessage {
  const name = business.replace(/\s+/g, " ").trim();
  const footer = `Sent for ${name} through Essex Local, in reply to a message sent to them.`;
  return {
    to,
    subject: `A reply from ${name}`,
    text: `${text}\n\n--\n${footer}`,
    html: `<div style="font:16px/1.5 system-ui,sans-serif;white-space:pre-wrap">${escapeHtml(text)}</div><p style="font:13px system-ui,sans-serif;color:#666">${escapeHtml(footer)}</p>`,
    replyTo,
    private: true,
  };
}

export function counterOf(rows: Message[], now: number): Counter {
  const answered = rows.filter((r) => r.status === "sent" && r.sentAt !== null && r.sentAt >= now - COUNTER_WINDOW_MS);
  const waiting = rows.filter((r) => (r.status === "open" || r.status === "sending") && r.triage.kind !== "spam");
  const business = waiting.filter((r) => r.triage.kind === "lead" || r.triage.kind === "booking");
  return {
    averageReplyMs: answered.length ? Math.round(answered.reduce((sum, r) => sum + Math.max(0, r.sentAt! - r.receivedAt), 0) / answered.length) : null,
    answered: answered.length,
    waiting: waiting.length,
    oldestWaitingMs: waiting.length ? Math.max(0, now - Math.min(...waiting.map((r) => r.receivedAt))) : null,
    waitingValue: business.reduce((sum, r) => sum + (r.triage.money.amount ?? 0), 0),
    waitingUnpriced: business.filter((r) => r.triage.money.amount === null).length,
  };
}

export function snoozeUntil(choice: "later" | "tomorrow" | "next_week", now: number): number {
  if (choice === "later") return now + 3 * HOUR;
  const today = todayIn(now);
  const days = choice === "tomorrow" ? 1 : 7 - weekdayOf(today);
  return instantOf(addDays(today, days), 8);
}

export function createRadarService(deps: RadarServiceDeps) {
  const { store, analytics, sessions, limiter, gmail } = deps;
  const now = deps.now ?? Date.now;
  const sealer = createSealer(deps.secret, "radar:gmail-token-key");
  const queues = new Map<string, Promise<unknown>>();
  const { audit, resolve, scoped } = createOwnerGate({ area: "radar", store, sessions, limiter, ipPolicy: POLICIES.radarIp, log: deps.log });

  const who = (context: OwnerContext) => context.session.contactHash.slice(0, 12);
  const log = (line: string) => deps.log?.(`[radar] ${line}`);

  function inTurn<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const next = (queues.get(key) ?? Promise.resolve()).then(fn, fn);
    const tail = next.catch(() => undefined);
    queues.set(key, tail);
    tail.then(() => {
      if (queues.get(key) === tail) queues.delete(key);
    });
    return next;
  }

  /** Revokes the grant at Google and forgets the token and every message it brought in. */
  async function dropGmail(businessId: string, radar: RadarFolder, reason: string) {
    const link = (await radar.settings()).gmail;
    if (!link) return;
    // Forgotten first, so a sync running now brings nothing more in.
    await radar.changeSettings((s) => ({ ...s, gmail: null, seen: [] }));
    const token = sealer.unseal(link.refresh);
    const revoked = token && gmail ? await gmail.revoke(token) : false;
    let removed = 0;
    for (const row of await radar.list()) if (row.source === "gmail" && (await radar.remove(row.id))) removed++;
    log(`event=gmail_disconnected business=${businessId} reason=${reason} revoked=${revoked} messages_deleted=${removed}`);
  }

  /**
   * The business's own folder. Opening it first removes anything held for an
   * earlier claimant, and a Gmail connection made by anybody but today's owner.
   */
  async function open(record: SiteRecord) {
    const owner = record.claimedBy!.contactHash;
    const held = await analytics.claim(record.businessId, owner);
    const radar = analytics.tenant(record.businessId).radar;
    const link = (await radar.settings()).gmail;
    if (link && link.owner !== owner) await dropGmail(record.businessId, radar, "owner_changed");
    return { held, radar };
  }

  const approved = (record: SiteRecord) => !awaitsReview(record, deps.claimReview);
  /** Replies go out from here only for an approved claim, and only with a mailer that really delivers. */
  const canEmail = (record: SiteRecord) => approved(record) && deps.mailer !== null && deps.mailer.provider !== "console";
  const demoAllowed = (record: SiteRecord, demo: unknown) => Boolean(demo) || record.businessId.startsWith("demo-");
  const stale = (row: MessageRow, at: number) => row.status === "sending" && row.sentAt !== null && at - row.sentAt > SENDING_STALE_MS;

  function wayFor(row: MessageRow, email: boolean): SendWay {
    if (row.demo) return "email";
    if (row.source === "gmail") return "gmail";
    if (row.from.email) return email ? "email" : "own_email";
    return row.from.phone ? "text" : "copy";
  }

  function formBlock(record: SiteRecord): string | null {
    if (record.siteStatus !== "published" || !record.siteSlug) return "Publish your free website first. Then you can add a message form to it.";
    return approved(record) ? null : "Your claim is waiting for review. The form can be switched on once it is approved.";
  }

  async function boardFor(context: OwnerContext): Promise<RadarBoard> {
    const { record, session } = context;
    const { held, radar } = await open(record);
    const [rows, settings, profile] = await Promise.all([radar.list(), radar.settings(), businessProfile(deps, record, held)]);
    const t = now();
    const email = canEmail(record);
    const views: MessageView[] = rows.map((row) => {
      // Parsing keeps only the message's own fields: the folder's bookkeeping never leaves the server.
      const message = messageSchema.parse(row);
      return {
        ...message,
        status: stale(row, t) ? "open" : message.status,
        sentAt: stale(row, t) ? null : message.sentAt,
        score: scoreOf(row.triage, row.receivedAt, t),
        way: wayFor(row, email),
        editWarnings: row.draft?.by === "you" ? editWarnings(row.draft.text, profile) : [],
      };
    });
    const live = views.filter((v) => v.status === "open" || v.status === "sending");
    const asleep = (v: MessageView) => v.snoozedUntil !== null && v.snoozedUntil > t;
    const blocked = formBlock(record);
    const link = settings.gmail;
    return {
      business: profile.name,
      hasOtherBusinesses: context.records.length > 1,
      demo: demoAllowed(record, held.demo),
      open: live.filter((v) => !asleep(v)).sort((a, b) => b.score - a.score || a.receivedAt - b.receivedAt),
      snoozed: live.filter(asleep).sort((a, b) => a.snoozedUntil! - b.snoozedUntil!),
      done: views
        .filter((v) => v.status === "sent" || v.status === "dismissed")
        .sort((a, b) => (b.sentAt ?? b.receivedAt) - (a.sentAt ?? a.receivedAt))
        .slice(0, DONE_SHOWN),
      counter: counterOf(rows, t),
      unchecked: rows.filter((r) => r.status === "open" && !r.checked).length,
      lastCheck: settings.lastCheck,
      style: settings.style ? { ...settings.style, traits: traitsOf(settings.style) } : null,
      form: { siteUrl: record.siteStatus === "published" && record.siteSlug ? `/b/${record.siteSlug}` : null, enabled: settings.contactForm && !blocked, blocked },
      gmail: {
        available: gmail !== null,
        connected: link && link.owner === session.contactHash ? { address: link.address, aiAllowed: link.aiAllowed, lastSyncAt: link.lastSyncAt } : null,
      },
      replyTo: session.email,
    };
  }

  /** A message that isn't in this business's folder: deleted, or somebody else's. Both look the same. */
  function missing(context: OwnerContext, caller: GateCaller, id: string): HttpError {
    audit("denied", who(context), caller, `reason=unknown_message business=${context.record.businessId} message=${id}`);
    return new HttpError(404, "NOT_FOUND", "That message isn’t here.");
  }

  /** The AI client, unless there is none or this business (or everyone) has used up the allowance. */
  async function aiFor(businessId: string, wanted: boolean): Promise<{ client: AiClient | null; noAiReason?: "not_configured" | "allowance" }> {
    if (!wanted) return { client: null };
    const client = deps.ai();
    if (!client) return { client: null, noAiReason: "not_configured" };
    const allowed =
      (await limiter.checkAsync(`radar:ai:${businessId}`, POLICIES.radarAiBusiness)).ok &&
      (await limiter.checkAsync("radar:ai:all", POLICIES.radarAiGlobal)).ok;
    return allowed ? { client } : { client: null, noAiReason: "allowance" };
  }

  function newMessage(input: Pick<Message, "source" | "from" | "subject" | "body" | "receivedAt">, profile: Parameters<typeof triageByRules>[1], extra: Partial<Message> = {}): Message {
    const triage = triageByRules(input, profile);
    return {
      id: newId(),
      demo: false,
      ...input,
      triage,
      checked: false,
      draft: null,
      flags: flagsOf(input, triage.kind),
      status: "open",
      snoozedUntil: null,
      sentAt: null,
      sentVia: null,
      version: 1,
      ...extra,
    };
  }

  /** Brings in new Gmail messages, and notices replies the owner already sent from Gmail. */
  function syncGmail(record: SiteRecord): Promise<string[]> {
    return inTurn(`gmail:${record.businessId}`, async () => {
      const opened = await open(record);
      const { radar } = opened;
      const link = (await radar.settings()).gmail;
      if (!link || !gmail) return [];
      const still = async () => (await radar.settings()).gmail?.refresh === link.refresh;
      try {
        const refresh = sealer.unseal(link.refresh);
        if (!refresh) throw new GmailError("token", true);
        const access = await gmail.accessToken(refresh);
        const profile = await businessProfile(deps, record, opened.held);
        const rows = await radar.list();
        const known = new Set([...(await radar.settings()).seen, ...rows.flatMap((r) => (r.external ? [r.external.id] : []))]);
        const remember = (id: string) => radar.changeSettings((s) => (s.gmail?.refresh === link.refresh ? { ...s, seen: [...s.seen, id] } : s));
        let added = 0;
        for (const { id } of await gmail.recent(access)) {
          if (added >= GMAIL_PER_CHECK) break;
          if (known.has(id)) continue;
          const mail = await gmail.message(access, id);
          if (!(await still())) return [];
          if (mail && mail.from.email !== link.address) {
            const message = newMessage({ source: "gmail", from: { ...mail.from, phone: null }, subject: mail.subject, body: mail.body, receivedAt: Math.min(mail.receivedAt, now()) }, profile);
            await radar.add(message, { id: mail.id, threadId: mail.threadId });
            added++;
          }
          await remember(id);
        }
        for (const row of (await radar.list()).filter((r) => r.source === "gmail" && r.status === "open" && r.external).slice(0, GMAIL_PER_CHECK)) {
          const replied = await gmail.repliedAt(access, row.external!.threadId, row.receivedAt).catch(() => null);
          if (replied) await radar.change(row.id, (r) => (r.status === "open" ? { ...r, status: "sent", sentAt: replied, sentVia: "gmail", snoozedUntil: null } : r));
        }
        await radar.changeSettings((s) => (s.gmail?.refresh === link.refresh ? { ...s, gmail: { ...s.gmail, lastSyncAt: now() } } : s));
        // A disconnect that landed during the writes above still leaves nothing behind.
        if (!(await still())) for (const row of await radar.list()) if (row.source === "gmail") await radar.remove(row.id);
        log(`event=gmail_synced business=${record.businessId} added=${added}`);
        return [];
      } catch (err) {
        if (!(err instanceof GmailError)) throw err;
        log(`event=gmail_failed business=${record.businessId} revoked=${err.revoked}`);
        if (!err.revoked) return ["Gmail didn’t answer, so nothing new came from it this time."];
        await radar.changeSettings((s) => ({ ...s, gmail: null, seen: [] }));
        return ["Google no longer allows Reply Radar to read your Gmail. Connect it again if you want that back."];
      }
    });
  }

  /**
   * One run over a business: collect, sort, draft, save. `guard` is asked again
   * after the slow part, before anything is written.
   */
  async function sweep(record: SiteRecord, options: { budgetMs: number; guard: () => Promise<void> }) {
    const notes = await syncGmail(record);
    const { held, radar } = await open(record);
    const [settings, rows] = await Promise.all([radar.settings(), radar.list()]);
    const t = now();
    const waiting = rows
      .filter((r) => r.status === "open" && !r.checked)
      .sort((a, b) => scoreOf(b.triage, b.receivedAt, t) - scoreOf(a.triage, a.receivedAt, t) || a.receivedAt - b.receivedAt);
    const batch = waiting.slice(0, RADAR_BATCH);
    if (!batch.length) {
      await radar.changeSettings((s) => ({ ...s, lastCheck: { at: now(), label: "No new messages to sort", notes } }));
      return;
    }
    const profile = await businessProfile(deps, record, held);
    const aiAllowed = (row: MessageRow) => row.source !== "gmail" || settings.gmail?.aiAllowed === true;
    const ai = await aiFor(record.businessId, batch.some(aiAllowed));
    const input = { messages: batch.map((r) => ({ id: r.id, subject: r.subject, body: r.body, from: { name: r.from.name }, aiAllowed: aiAllowed(r) })), profile, style: settings.style };
    let run: Awaited<ReturnType<typeof runRadar>>;
    try {
      const go = () => runRadar({ ...ai, now: deps.now, budgetMs: options.budgetMs, log: deps.log }, input);
      run = ai.client ? await audited({ feature: "radar", businessId: record.businessId }, go, (r) => ({ outcome: r.mode })) : await go();
    } catch (err) {
      if (!(err instanceof AiUnavailableError)) throw err;
      // With keys set and every provider down: nothing is sorted or drafted by fixed rules in the AI's place.
      const label = "The AI couldn’t be reached, so nothing new was sorted or drafted. Tap “Check now” to try again.";
      await radar.changeSettings((s) => ({ ...s, lastCheck: { at: now(), label, notes } }));
      log(`event=ai_failed business=${record.businessId} messages=${batch.length}`);
      throw new HttpError(503, "AI_UNAVAILABLE", label);
    }
    await options.guard();
    for (const result of run.results) {
      await radar.change(result.id, (row) => {
        if (row.status !== "open" || row.checked) return row;
        // Words the owner wrote while this ran are theirs to keep.
        const mine = row.draft?.by === "you";
        return { ...row, triage: result.triage, draft: mine ? row.draft : result.draft, flags: result.flags, checked: true, version: mine ? row.version : row.version + 1 };
      });
    }
    const more = waiting.length - batch.length;
    await radar.changeSettings((s) => ({
      ...s,
      lastCheck: { at: now(), label: run.label, notes: [...notes, ...run.notes, ...(more > 0 ? [`${more} more will be sorted on the next check.`] : [])] },
    }));
    log(`event=sorted business=${record.businessId} messages=${batch.length} mode=${run.mode}`);
  }

  /** A model run takes seconds, long enough for the business to change hands. Asked again before anything is saved. */
  async function stillTheirs(context: OwnerContext, token: string | null | undefined, caller: GateCaller) {
    const session = await sessions.get(token);
    const record = await store.get(context.record.businessId);
    if (!session || session.contactHash !== context.session.contactHash) {
      audit("denied", who(context), caller, "reason=session_ended_during_run");
      throw notSignedIn();
    }
    if (!record || !isRegisteredTo(record, session.contactHash)) {
      audit("denied", who(context), caller, "reason=ownership_changed_during_run");
      throw notFound();
    }
  }

  function handoff(row: MessageRow, way: Exclude<SendWay, "email">, business: string, ownGmail: string | null): SendResponse {
    const text = row.draft!.text;
    const q = encodeURIComponent;
    const href =
      way === "own_email"
        ? `mailto:${q(row.from.email!).replace(/%40/g, "@")}?subject=${q(`A reply from ${business}`)}&body=${q(text.replace(/\n/g, "\r\n"))}`
        : way === "text"
          ? `sms:${row.from.phone!.replace(/[^\d+]/g, "")}?&body=${q(text)}`
          : way === "gmail"
            ? `https://mail.google.com/mail/${ownGmail ? `?authuser=${q(ownGmail)}` : ""}#inbox/${q(row.external?.threadId ?? "")}`
            : null;
    return { outcome: "handoff", way, href, text };
  }

  const conflict = (message: string) => new HttpError(409, "CONFLICT", message);

  function apply(row: MessageRow, change: MessageAction, profile: Parameters<typeof triageByRules>[1], style: Parameters<typeof rulesDraft>[3]): MessageRow {
    const t = now();
    const isOpen = row.status === "open" || stale(row, t);
    const asOpen = { ...row, status: "open" as const, sentAt: null };
    const need = (ok: boolean) => {
      if (!ok) throw conflict("That message has moved on. Reload to see where it is now.");
    };
    switch (change.action) {
      case "edit": {
        need(isOpen);
        const text = cleanBody(change.text);
        if (!text) throw new HttpError(422, "VALIDATION_FAILED", "Write something first.", { fields: [{ path: "text", message: "Write something first." }] });
        return { ...asOpen, draft: { text, by: "you", score: null, writer: null, note: null }, version: row.version + 1 };
      }
      case "snooze":
        need(isOpen);
        return { ...asOpen, snoozedUntil: snoozeUntil(change.until, t) };
      case "wake":
        need(isOpen);
        return { ...asOpen, snoozedUntil: null };
      case "dismiss":
        need(isOpen);
        return { ...asOpen, status: "dismissed", snoozedUntil: null };
      case "reopen":
        need(row.status === "dismissed");
        return { ...row, status: "open" };
      case "not_spam": {
        need(isOpen && row.triage.kind === "spam");
        const ruled = triageByRules(row, profile);
        const text = readable(row).sentences.join("\n");
        const kind = ruled.kind === "spam" ? ("question" as const) : ruled.kind;
        const triage = { kind, urgency: urgencyOf(text, kind), money: moneyOf(text, kind, profile), by: "rules" as const };
        const draft = row.draft ?? { text: rulesDraft(row, triage, profile, style), by: "rules" as const, score: null, writer: null, note: null };
        return { ...asOpen, triage, draft, flags: flagsOf(row, kind), checked: true, version: row.version + 1 };
      }
      case "sent_myself":
        need(isOpen);
        if (row.version !== change.version) throw conflict("The reply changed since you saw it. Read it again.");
        return { ...row, status: "sent", sentAt: t, sentVia: row.source === "gmail" ? "gmail" : "own_app", snoozedUntil: null };
    }
  }

  /** Whether the published page at this address should carry the message form. Reads only. */
  async function formAt(slug: string): Promise<SiteRecord | null> {
    const record = await store.getBySlug(slug);
    if (!record || record.siteStatus !== "published" || !hasOwner(record) || record.claimedBy!.channel !== "email" || !approved(record)) return null;
    const tenant = analytics.tenant(record.businessId);
    const [profile, settings] = await Promise.all([tenant.profile(), tenant.radar.settings()]);
    // Switched on by the owner who holds it today, not by an earlier one.
    return settings.contactForm && profile?.owner === record.claimedBy!.contactHash ? record : null;
  }

  return {
    formAt,

    /** The public form on a published website. Anyone can reach this, so it believes nothing. */
    async submitForm(slug: string, fields: Record<string, string>, caller: GateCaller): Promise<FormResult> {
      const busy: FormResult = { ok: false, status: 429, message: "Too many messages have been sent just now. Please try again later, or call instead." };
      if (!(await limiter.checkAsync(`radar:form:ip:${caller.ip}`, POLICIES.radarFormIp)).ok) return busy;
      const record = await formAt(slug);
      if (!record) return { ok: false, status: 404, message: "This page isn’t taking messages." };
      // A box people never see. Something that fills it in is told it worked, and nothing is kept.
      if (fields.website) return { ok: true, status: 200 };
      const name = cleanLine(fields.name ?? "", 80);
      const rawEmail = (fields.email ?? "").trim();
      const rawPhone = (fields.phone ?? "").trim();
      const email = rawEmail ? asEmail(rawEmail) : null;
      const phone = rawPhone ? asPhone(rawPhone) : null;
      const body = cleanBody((fields.message ?? "").slice(0, FORM_MESSAGE_MAX * 2));
      const problem = !name
        ? "Please add your name."
        : rawEmail && !email
          ? "That email address doesn’t look right."
          : rawPhone && !phone
            ? "That phone number doesn’t look right."
            : !email && !phone
              ? "Please add an email address or a phone number, so they can reply."
              : body.length < 5
                ? "Please write your message."
                : body.length > FORM_MESSAGE_MAX
                  ? `Please keep your message under ${FORM_MESSAGE_MAX} characters.`
                  : null;
      if (problem) return { ok: false, status: 422, message: problem };
      if (
        !(await limiter.checkAsync(`radar:form:business:${record.businessId}`, POLICIES.radarFormBusiness)).ok ||
        !(await limiter.checkAsync("radar:form:all", POLICIES.radarFormGlobal)).ok
      ) return busy;
      const tenant = analytics.tenant(record.businessId);
      const profile = await businessProfile(deps, record, (await tenant.profile())!);
      const message = newMessage({ source: "form", from: { name, email, phone }, subject: null, body, receivedAt: now() }, profile);
      await tenant.radar.add(message);
      log(`event=form_message business=${record.businessId} message=${message.id}`);
      return { ok: true, status: 200 };
    },

    async board(token: string | null | undefined, caller: GateCaller, query: Input = {}): Promise<RadarBoard> {
      const context = await resolve(token, caller, "view", "radarRead");
      await accept(noQuerySchema, await scoped(context, caller, query));
      return boardFor(context);
    },

    async paste(token: string | null | undefined, caller: GateCaller, input: Input): Promise<RadarBoard> {
      const context = await resolve(token, caller, "paste", "radarPaste");
      const given = await accept(pasteSchema, await scoped(context, caller, input));
      const body = cleanBody(given.message);
      const wrong = (path: string, message: string) => new HttpError(422, "VALIDATION_FAILED", message, { fields: [{ path, message }] });
      if (body.replace(/[^\p{L}\p{N}]/gu, "").length < 3) throw wrong("message", "Paste the message first.");
      const reach = given.replyTo ?? "";
      const email = reach ? asEmail(reach) : null;
      const phone = reach && !email ? asPhone(reach) : null;
      if (reach && !email && !phone) throw wrong("replyTo", "Enter their email address or phone number, or leave it empty.");
      const { held, radar } = await open(context.record);
      const profile = await businessProfile(deps, context.record, held);
      const message = newMessage({ source: "pasted", from: { name: cleanLine(given.name ?? "", 80), email, phone }, subject: cleanLine(given.subject ?? "", 160), body, receivedAt: now() }, profile);
      await radar.add(message);
      audit("message_added", who(context), caller, `business=${context.record.businessId} message=${message.id}`);
      return boardFor(context);
    },

    /** "Check now": collect, sort and draft. Sends nothing. */
    async check(token: string | null | undefined, caller: GateCaller, input: Input = {}): Promise<RadarBoard> {
      const context = await resolve(token, caller, "check", "radarCheck");
      await accept(noQuerySchema, await scoped(context, caller, input));
      await inTurn(`check:${context.record.businessId}`, () => sweep(context.record, { budgetMs: deps.budgetMs ?? RADAR_TIMING.budgetMs, guard: () => stillTheirs(context, token, caller) }));
      return boardFor(context);
    },

    async act(token: string | null | undefined, caller: GateCaller, input: Input): Promise<RadarBoard> {
      const context = await resolve(token, caller, "message", "radarWrite");
      const change = await accept(messageActionSchema, await scoped(context, caller, input));
      const { held, radar } = await open(context.record);
      const [profile, settings] = await Promise.all([businessProfile(deps, context.record, held), radar.settings()]);
      const next = await radar.change(change.id, (row) => apply(row, change, profile, settings.style));
      if (!next) throw missing(context, caller, change.id);
      audit(`message_${change.action}`, who(context), caller, `business=${context.record.businessId} message=${change.id}`);
      return boardFor(context);
    },

    /** The only way anything is sent: this owner, this message, the words they were looking at. */
    async send(token: string | null | undefined, caller: GateCaller, input: Input): Promise<SendResponse> {
      const context = await resolve(token, caller, "send", "radarSend");
      const { id, version, confirmed } = await accept(sendSchema, await scoped(context, caller, input));
      const { record, session } = context;
      return inTurn(`send:${record.businessId}:${id}`, async (): Promise<SendResponse> => {
        const { held, radar } = await open(record);
        const row = await radar.get(id);
        if (!row) throw missing(context, caller, id);
        const t = now();
        if (row.status === "sent" || (row.status === "sending" && !stale(row, t))) throw conflict("That reply has already been sent.");
        if (row.status === "dismissed") throw conflict("That message was dismissed. Bring it back first.");
        if (!row.draft?.text.trim()) throw conflict("There is no reply to send yet. Write one, or check for drafts.");
        if (row.version !== version) throw conflict("The reply changed since you saw it. Read it again, then tap Send.");
        if (row.flags.length > 0 && !confirmed) throw conflict("Check the flagged points, then tap Send anyway.");
        const way = wayFor(row, canEmail(record));
        const profile = await businessProfile(deps, record, held);
        if (way !== "email") {
          audit("handoff", who(context), caller, `business=${record.businessId} message=${id} way=${way}`);
          return handoff(row, way, profile.name, (await radar.settings()).gmail?.address ?? null);
        }
        if (!row.demo) {
          await limiter.enforceAsync([
            [`radar:mail:${session.contactHash}`, POLICIES.radarSend],
            [`radar:mail:business:${record.businessId}`, POLICIES.radarSendBusiness],
            ["radar:mail:all", POLICIES.radarSendGlobal],
          ]);
        }
        await radar.change(id, (r) => ({ ...r, status: "sending", sentAt: t }));
        if (!row.demo) {
          try {
            await deps.mailer!.send(replyMail(row.from.email!, row.draft.text, profile.name, session.email));
          } catch {
            await radar.change(id, (r) => ({ ...r, status: "open", sentAt: null }));
            audit("send_failed", who(context), caller, `business=${record.businessId} message=${id}`);
            throw new HttpError(502, "UPSTREAM_ERROR", "We couldn’t send that. It’s still here; try again in a minute.");
          }
        }
        await radar.change(id, (r) => ({ ...r, status: "sent", sentAt: now(), sentVia: row.demo ? "demo" : "email", snoozedUntil: null }));
        audit("sent", who(context), caller, `business=${record.businessId} message=${id} via=${row.demo ? "demo" : "email"}`);
        return { outcome: "sent", board: await boardFor(context) };
      });
    },

    async remove(token: string | null | undefined, caller: GateCaller, input: Input): Promise<RadarBoard> {
      const context = await resolve(token, caller, "message_delete", "radarWrite");
      const { id } = await accept(removeMessageSchema, await scoped(context, caller, input));
      const { radar } = await open(context.record);
      if (!(await radar.remove(id))) throw missing(context, caller, id);
      audit("message_deleted", who(context), caller, `business=${context.record.businessId} message=${id}`);
      return boardFor(context);
    },

    /** Deletes everything Reply Radar holds for this business, and disconnects Gmail. */
    async wipe(token: string | null | undefined, caller: GateCaller, input: Input): Promise<RadarBoard> {
      const context = await resolve(token, caller, "delete_all", "radarWrite");
      await accept(wipeSchema, await scoped(context, caller, input));
      const { radar } = await open(context.record);
      await inTurn(`gmail:${context.record.businessId}`, async () => {
        await dropGmail(context.record.businessId, radar, "delete_all");
        await radar.wipe();
      });
      audit("all_deleted", who(context), caller, `business=${context.record.businessId}`);
      return boardFor(context);
    },

    /** Reads the habits in a sample, and keeps it only once the owner approves what was read. */
    async style(token: string | null | undefined, caller: GateCaller, input: Input): Promise<StyleResponse> {
      const context = await resolve(token, caller, "style", "radarWrite");
      const { sample, approve } = await accept(styleRequestSchema, await scoped(context, caller, input));
      const style = learnStyle(cleanBody(sample));
      if (!approve) return { preview: { style, traits: traitsOf(style) } };
      const { radar } = await open(context.record);
      await radar.changeSettings((s) => ({ ...s, style: { ...style, approvedAt: now() } }));
      // Drafts still waiting, other than the owner's own words, are written again at the next check.
      for (const row of await radar.list()) {
        if (row.status === "open" && row.checked && row.draft && row.draft.by !== "you") await radar.change(row.id, (r) => ({ ...r, checked: false }));
      }
      audit("style_approved", who(context), caller, `business=${context.record.businessId}`);
      return { board: await boardFor(context) };
    },

    async removeStyle(token: string | null | undefined, caller: GateCaller, input: Input = {}): Promise<RadarBoard> {
      const context = await resolve(token, caller, "style_delete", "radarWrite");
      await accept(noQuerySchema, await scoped(context, caller, input));
      const { radar } = await open(context.record);
      await radar.changeSettings((s) => ({ ...s, style: null }));
      return boardFor(context);
    },

    async settings(token: string | null | undefined, caller: GateCaller, input: Input): Promise<RadarBoard> {
      const context = await resolve(token, caller, "settings", "radarWrite");
      const { contactForm } = await accept(settingsSchema, await scoped(context, caller, input));
      const blocked = contactForm ? formBlock(context.record) : null;
      if (blocked) throw conflict(blocked);
      const { radar } = await open(context.record);
      await radar.changeSettings((s) => ({ ...s, contactForm }));
      audit("form_switched", who(context), caller, `business=${context.record.businessId} on=${contactForm}`);
      return boardFor(context);
    },

    /** The three example messages, for a demo business. Loading them again starts the example over. */
    async demo(token: string | null | undefined, caller: GateCaller, input: Input = {}): Promise<RadarBoard> {
      const context = await resolve(token, caller, "demo", "radarWrite");
      await accept(noQuerySchema, await scoped(context, caller, input));
      const { held, radar } = await open(context.record);
      if (!demoAllowed(context.record, held.demo)) throw notFound();
      const profile = await businessProfile(deps, context.record, held);
      for (const row of await radar.list()) if (row.demo) await radar.remove(row.id);
      const t = now();
      for (const example of DEMO_MESSAGES) {
        const { receivedAt, sentAt } = demoTimes(example, t);
        const base = newMessage({ source: "form", from: { ...example.from, phone: null }, subject: example.subject, body: example.body, receivedAt }, profile, { demo: true });
        await radar.add(
          sentAt === null
            ? base
            : { ...base, checked: true, status: "sent", sentAt, sentVia: "demo", draft: { text: rulesDraft(base, base.triage, profile, null), by: "rules", score: null, writer: null, note: null } },
        );
      }
      await radar.changeSettings((s) => ({ ...s, lastCheck: null }));
      return boardFor(context);
    },

    /* ── Gmail ── */

    /** The address to send the owner to, and the cookie that remembers this attempt. */
    async gmailStart(token: string | null | undefined, caller: GateCaller, input: Input, redirectUri: string): Promise<{ url: string; flow: string }> {
      const context = await resolve(token, caller, "gmail_start", "radarWrite");
      const { aiAllowed } = await accept(gmailConnectSchema, await scoped(context, caller, input));
      if (!gmail) throw notFound();
      if (!approved(context.record)) throw new HttpError(409, "REVIEW_PENDING", "Your claim is waiting for review. Gmail can be connected once it is approved.");
      const flow = newGmailFlow({ businessId: context.record.businessId, owner: context.session.contactHash, aiAllowed });
      return { url: gmail.authorizeUrl(flow, redirectUri, context.session.email), flow: sealGmailFlow(flow, deps.secret, now()) };
    },

    async gmailFinish(
      token: string | null | undefined,
      caller: GateCaller,
      answer: { code: string | null; state: string | null; error: string | null; cookie: string | undefined },
      redirectUri: string,
    ): Promise<"connected" | "cancelled" | "no_access" | "failed"> {
      const context = await resolve(token, caller, "gmail_finish", "radarWrite");
      const flow = openGmailFlow(answer.cookie, answer.state, deps.secret, now());
      // Finished by the same owner, on the same business, as started it.
      if (!gmail || !flow || flow.owner !== context.session.contactHash || flow.businessId !== context.record.businessId || !approved(context.record)) return "failed";
      if (!answer.code) return answer.error === "access_denied" ? "cancelled" : "failed";
      try {
        const granted = await gmail.exchange(answer.code, flow, redirectUri);
        if (!granted.scopes.includes(GMAIL_SCOPE) || !granted.refreshToken) {
          await gmail.revoke(granted.refreshToken ?? granted.accessToken);
          return "no_access";
        }
        const address = await gmail.address(granted.accessToken);
        const { radar } = await open(context.record);
        await radar.changeSettings((s) => ({
          ...s,
          seen: [],
          gmail: { owner: flow.owner, address, refresh: sealer.seal(granted.refreshToken!), connectedAt: now(), aiAllowed: flow.aiAllowed, lastSyncAt: null },
        }));
        audit("gmail_connected", who(context), caller, `business=${context.record.businessId} ai=${flow.aiAllowed}`);
        return "connected";
      } catch (err) {
        if (!(err instanceof GmailError)) throw err;
        log(`event=gmail_connect_failed business=${context.record.businessId}`);
        return "failed";
      }
    },

    async gmailDisconnect(token: string | null | undefined, caller: GateCaller, input: Input = {}): Promise<RadarBoard> {
      const context = await resolve(token, caller, "gmail_disconnect", "radarWrite");
      await accept(noQuerySchema, await scoped(context, caller, input));
      const { radar } = await open(context.record);
      await inTurn(`gmail:${context.record.businessId}`, () => dropGmail(context.record.businessId, radar, "owner_asked"));
      return boardFor(context);
    },

    /* ── the morning run ── */

    /**
     * Once each morning (New Jersey time), for every business with something new:
     * collect, sort and draft, so the ranked list is waiting. It never sends.
     */
    async morning(): Promise<number> {
      const { day, hour } = localTime(now());
      if (hour < MORNING_FROM || hour >= MORNING_TO) return 0;
      let ran = 0;
      for (const record of await store.list()) {
        if (!hasOwner(record) || record.claimedBy!.channel !== "email" || !approved(record)) continue;
        const owner = record.claimedBy!.contactHash;
        try {
          const tenant = analytics.tenant(record.businessId);
          if ((await tenant.profile())?.owner !== owner) continue;
          const settings = await tenant.radar.settings();
          if (settings.morningDay === day) continue;
          if (!(settings.gmail && gmail) && !(await tenant.radar.list()).some((r) => r.status === "open" && !r.checked)) continue;
          await tenant.radar.changeSettings((s) => ({ ...s, morningDay: day }));
          await inTurn(`check:${record.businessId}`, () =>
            sweep(record, {
              budgetMs: deps.budgetMs ?? RADAR_TIMING.morningBudgetMs,
              guard: async () => {
                const current = await store.get(record.businessId);
                if (!current || !isRegisteredTo(current, owner)) throw new Error("ownership changed");
              },
            }),
          );
          ran++;
        } catch (err) {
          log(`event=morning_failed business=${record.businessId} error=${(err as Error).name}`);
        }
      }
      if (ran) log(`event=morning_run businesses=${ran}`);
      return ran;
    },
  };
}

export type RadarService = ReturnType<typeof createRadarService>;
