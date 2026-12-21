/**
 * Voice Inbox: everything the /api/voice routes do.
 *
 * An owner speaks or types a note, and the orchestrator (lib/server/ai/voice.ts)
 * turns it into drafts for them to approve, edit or dismiss. Nothing here sends,
 * posts or publishes anything: approving only marks a draft, and the owner
 * copies it out themselves.
 *
 * The business always comes from the signed-in session, through the same door
 * as Owner Analytics, and notes live in that business's own folder.
 *
 * Plain inputs and plain data with dependencies injected, so it is tested
 * without HTTP.
 */
import { randomBytes } from "node:crypto";

import type { SiteRecord } from "../../sites/schemas.ts";
import {
  answerSchema,
  itemActionSchema,
  removeNoteSchema,
  submitNoteSchema,
  type ItemAction,
  type SubmitOutcome,
  type VoiceEntry,
  type VoiceInbox,
} from "../../voice/types.ts";
import { accept, createOwnerGate, notFound, notSignedIn, type GateCaller, type Input, type OwnerContext } from "../account/gate.ts";
import { isRegisteredTo } from "../account/ownership.ts";
import { businessProfile, type PublicListing } from "../account/profile.ts";
import type { AccountSessions } from "../account/session.ts";
import { runVoice, type VoiceRun } from "../ai/voice.ts";
import { audited } from "../ai/audit.ts";
import { AiUnavailableError, type AiClient } from "../ai/providers.ts";
import { noQuerySchema } from "../../analytics/types.ts";
import type { AnalyticsStore } from "../analytics/store.ts";
import { addDays, todayIn, WEEKDAYS, weekdayOf } from "../analytics/time.ts";
import { HttpError } from "../sites/http.ts";
import { POLICIES, type Limiter } from "../sites/limits.ts";
import type { SiteStore } from "../sites/store.ts";
import type { BusinessProfile } from "./checks.ts";
import { cleanNote, noteProblem } from "./text.ts";

export type VoiceListing = PublicListing;

export interface VoiceServiceDeps {
  store: SiteStore;
  analytics: AnalyticsStore;
  sessions: AccountSessions;
  limiter: Limiter;
  /** Null when no AI key is set up. */
  ai: () => AiClient | null;
  listing?: (businessId: string) => Promise<VoiceListing>;
  /** The whole AI run's time allowance, if not the usual. */
  budgetMs?: number;
  now?: () => number;
  log?: (line: string) => void;
}

const newId = () => randomBytes(8).toString("hex");

export function createVoiceService(deps: VoiceServiceDeps) {
  const { store, analytics, sessions, limiter } = deps;
  const now = deps.now ?? Date.now;
  const queues = new Map<string, Promise<unknown>>();
  const { audit, resolve, scoped } = createOwnerGate({ area: "voice", store, sessions, limiter, ipPolicy: POLICIES.voiceIp, log: deps.log });

  const who = (context: OwnerContext) => context.session.contactHash.slice(0, 12);

  /**
   * The business's own folder. Opening it first removes anything held for an
   * earlier claimant, so nobody reads someone else's notes.
   */
  async function open(record: SiteRecord) {
    const held = await analytics.claim(record.businessId, record.claimedBy!.contactHash);
    return { held, notes: analytics.tenant(record.businessId).voice };
  }

  async function profileOf(record: SiteRecord): Promise<BusinessProfile> {
    return businessProfile(deps, record, (await open(record)).held);
  }

  function closedTomorrow(profile: BusinessProfile) {
    const day = WEEKDAYS[weekdayOf(addDays(todayIn(now()), 1))];
    return profile.hours.some((line) => line.startsWith(`${day}:`) && /closed/i.test(line));
  }

  /** The AI client, unless there is none or this business (or everyone) has used up the allowance. */
  async function aiFor(businessId: string): Promise<{ client: AiClient | null; noAiReason?: "not_configured" | "allowance" }> {
    const client = deps.ai();
    if (!client) return { client: null, noAiReason: "not_configured" };
    const allowed =
      (await limiter.checkAsync(`voice:ai:${businessId}`, POLICIES.voiceAiBusiness)).ok &&
      (await limiter.checkAsync("voice:ai:all", POLICIES.voiceAiGlobal)).ok;
    return allowed ? { client } : { client: null, noAiReason: "allowance" };
  }

  async function run(context: OwnerContext, profile: BusinessProfile, note: { transcript: string; answer: string | null; question: string | null }) {
    const ai = await aiFor(context.record.businessId);
    const go = () => runVoice({ ...ai, now: deps.now, budgetMs: deps.budgetMs, log: deps.log }, { ...note, profile, closedTomorrow: closedTomorrow(profile) });
    try {
      return ai.client
        ? await audited({ feature: "voice", businessId: context.record.businessId }, go, (r) => ({ outcome: r.outcome === "question" ? "question" : r.mode }))
        : await go();
    } catch (err) {
      if (!(err instanceof AiUnavailableError)) throw err;
      // With keys set and every provider down: an honest error. Nothing is saved, so the note can be sent again.
      deps.log?.(`[voice] event=ai_failed business=${context.record.businessId}`);
      throw new HttpError(503, "AI_UNAVAILABLE", "The AI couldn’t be reached, so your note wasn’t turned into drafts. Please try again in a minute.");
    }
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

  /** A note that isn't in this business's folder: deleted, or somebody else's. Both look the same. */
  function missing(context: OwnerContext, caller: GateCaller, entryId: string): HttpError {
    audit("denied", who(context), caller, `reason=unknown_note business=${context.record.businessId} note=${entryId}`);
    return new HttpError(404, "NOT_FOUND", "That note isn’t here.");
  }

  function fromRun(result: VoiceRun): Pick<VoiceEntry, "status" | "question" | "mode" | "label" | "items" | "notes"> {
    if (result.outcome === "question") {
      return { status: "needs_answer", question: result.question, mode: result.mode, label: result.label, items: [], notes: [] };
    }
    return {
      status: "ready",
      question: null,
      mode: result.mode,
      label: result.label,
      items: result.drafts.map((d) => ({ ...d, id: newId(), status: "pending" as const, edited: false })),
      notes: result.notes,
    };
  }

  function inTurn<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const next = (queues.get(key) ?? Promise.resolve()).then(fn, fn);
    const tail = next.catch(() => undefined);
    queues.set(key, tail);
    tail.then(() => {
      if (queues.get(key) === tail) queues.delete(key);
    });
    return next;
  }

  function apply(item: VoiceEntry["items"][number], change: ItemAction): VoiceEntry["items"][number] {
    if (change.action !== "edit") return { ...item, status: ({ approve: "approved", dismiss: "dismissed", restore: "pending" } as const)[change.action] };
    const title = cleanNote(change.title).replace(/\n/g, " ");
    const text = cleanNote(change.text);
    if (!title || (!text && (item.kind === "reply" || item.kind === "post"))) {
      throw new HttpError(422, "VALIDATION_FAILED", "Write something first.", { fields: [{ path: title ? "text" : "title", message: "Write something first." }] });
    }
    // An approval was for the old words.
    return { ...item, title, text, edited: true, status: "pending" };
  }

  return {
    async inbox(token: string | null | undefined, caller: GateCaller, query: Input = {}): Promise<VoiceInbox> {
      const context = await resolve(token, caller, "view", "voiceRead");
      await accept(noQuerySchema, await scoped(context, caller, query));
      const profile = await profileOf(context.record);
      return { business: profile.name, hasOtherBusinesses: context.records.length > 1, entries: await analytics.tenant(context.record.businessId).voice.list() };
    },

    async submit(token: string | null | undefined, caller: GateCaller, input: Input): Promise<SubmitOutcome> {
      const context = await resolve(token, caller, "note", "voiceNote");
      const { transcript, source } = await accept(submitNoteSchema, await scoped(context, caller, input));
      const note = cleanNote(transcript);
      const problem = noteProblem(note);
      if (problem) return { outcome: "retry", message: problem };
      const profile = await profileOf(context.record);
      const result = await run(context, profile, { transcript: note, answer: null, question: null });
      await stillTheirs(context, token, caller);
      const entry: VoiceEntry = { id: newId(), createdAt: now(), source, transcript: note, answer: null, ...fromRun(result) };
      await analytics.tenant(context.record.businessId).voice.add(entry);
      audit("note_saved", who(context), caller, `business=${context.record.businessId} note=${entry.id} status=${entry.status} mode=${entry.mode}`);
      return { outcome: "entry", business: profile.name, entry };
    },

    /** The owner's reply to the one clarifying question. */
    async answer(token: string | null | undefined, caller: GateCaller, input: Input): Promise<SubmitOutcome> {
      const context = await resolve(token, caller, "note_answer", "voiceNote");
      const { entryId, answer } = await accept(answerSchema, await scoped(context, caller, input));
      const id = context.record.businessId;
      return inTurn(`${id}:${entryId}`, async (): Promise<SubmitOutcome> => {
        const { notes } = await open(context.record);
        const entry = await notes.get(entryId);
        if (!entry) throw missing(context, caller, entryId);
        if (entry.status !== "needs_answer") throw new HttpError(409, "CONFLICT", "That question has already been answered.");
        const reply = cleanNote(answer);
        const problem = noteProblem(reply, { answering: true });
        if (problem) return { outcome: "retry", message: problem };
        const profile = await profileOf(context.record);
        const result = await run(context, profile, { transcript: entry.transcript, answer: reply, question: entry.question });
        await stillTheirs(context, token, caller);
        // The question is kept beside its answer; it is never asked twice.
        const next = await notes.change(entryId, (e) => ({ ...e, ...fromRun(result), question: e.question, answer: reply }));
        if (!next) throw missing(context, caller, entryId);
        return { outcome: "entry", business: profile.name, entry: next };
      });
    },

    /** Approve, edit, dismiss or bring back one draft. Nothing leaves this server. */
    async act(token: string | null | undefined, caller: GateCaller, input: Input): Promise<VoiceEntry> {
      const context = await resolve(token, caller, "item", "voiceWrite");
      const change = await accept(itemActionSchema, await scoped(context, caller, input));
      const { notes } = await open(context.record);
      const next = await notes.change(change.entryId, (entry) => {
        if (!entry.items.some((i) => i.id === change.itemId)) throw new HttpError(404, "NOT_FOUND", "That draft isn’t here any more. Reload to see the latest.");
        return { ...entry, items: entry.items.map((i) => (i.id === change.itemId ? apply(i, change) : i)) };
      });
      if (!next) throw missing(context, caller, change.entryId);
      audit(`item_${change.action}`, who(context), caller, `business=${context.record.businessId} note=${change.entryId}`);
      return next;
    },

    /** Deletes a note: the words and everything made from them. */
    async remove(token: string | null | undefined, caller: GateCaller, input: Input) {
      const context = await resolve(token, caller, "note_delete", "voiceWrite");
      const { entryId } = await accept(removeNoteSchema, await scoped(context, caller, input));
      const { notes } = await open(context.record);
      if (!(await notes.remove(entryId))) throw missing(context, caller, entryId);
      audit("note_deleted", who(context), caller, `business=${context.record.businessId} note=${entryId}`);
      return { ok: true as const };
    },
  };
}

export type VoiceService = ReturnType<typeof createVoiceService>;
