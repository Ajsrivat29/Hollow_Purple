/**
 * Voice Inbox: what a spoken note, and what comes out of it, look like. Shared
 * by the server and the browser. No server-only imports.
 *
 * Nothing in here lets the browser name a business: the server decides which one
 * from the signed-in session. Unknown fields are refused.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { z } from "zod";

export const VOICE_MAX_SECONDS = 60;
/** About what a fast talker gets into a minute, with room to spare. */
export const VOICE_MAX_CHARS = 2_000;
/** Notes kept per business. The oldest go when a new one arrives. */
export const VOICE_KEEP = 50;

export const ITEM_KINDS = ["todo", "supply", "reply", "post"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export const KIND_LABELS: Record<ItemKind, string> = {
  todo: "To-do list",
  supply: "Restock and supplies",
  reply: "Replies to send",
  post: "Post for tomorrow",
};

export const PRIORITIES = ["high", "medium", "low"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const ITEM_TITLE_MAX = 90;
export const ITEM_TEXT_MAX = 700;

const hexId = z.string().regex(/^[a-f0-9]{16}$/, "That note isn’t here.");

export const voiceItemSchema = z.object({
  id: hexId,
  kind: z.enum(ITEM_KINDS),
  title: z.string().max(ITEM_TITLE_MAX),
  text: z.string().max(ITEM_TEXT_MAX),
  priority: z.enum(PRIORITIES).nullable(),
  /** The owner's own words this came from. */
  heard: z.array(z.string().max(VOICE_MAX_CHARS)).max(6),
  status: z.enum(["pending", "approved", "dismissed"]),
  edited: z.boolean(),
  /** "ai": written by a model. "rules": built straight from the note by plain code. */
  by: z.enum(["ai", "rules"]),
  /** The reviewer's score out of five, or null if no model reviewed it. */
  score: z.number().int().min(1).max(5).nullable(),
  /** The reviewer's reservation in a few words, when the score is under five. */
  note: z.string().max(200).nullable().default(null),
});
export type VoiceItem = z.infer<typeof voiceItemSchema>;

export const voiceEntrySchema = z.object({
  id: hexId,
  createdAt: z.number(),
  source: z.enum(["speech", "typed"]),
  transcript: z.string().max(VOICE_MAX_CHARS),
  /** The one clarifying question, if the note was unclear. */
  question: z.string().max(240).nullable(),
  answer: z.string().max(VOICE_MAX_CHARS).nullable(),
  status: z.enum(["needs_answer", "ready"]),
  mode: z.enum(["ai", "rules"]),
  label: z.string().max(300),
  items: z.array(voiceItemSchema).max(24),
  notes: z.array(z.string().max(300)).max(10),
});
export type VoiceEntry = z.infer<typeof voiceEntrySchema>;

/* ─────────────────────────────── requests ────────────────────────────── */

const spoken = z.string().max(VOICE_MAX_CHARS, "That note is too long. Keep it to about a minute.");
const source = z.enum(["speech", "typed"]).default("typed");

export const submitNoteSchema = z.strictObject({ transcript: spoken, source });
export const answerSchema = z.strictObject({ entryId: hexId, answer: spoken, source });
export const itemActionSchema = z.discriminatedUnion("action", [
  z.strictObject({ entryId: hexId, itemId: hexId, action: z.enum(["approve", "dismiss", "restore"]) }),
  z.strictObject({
    entryId: hexId,
    itemId: hexId,
    action: z.literal("edit"),
    title: z.string().trim().min(1, "Give it a title.").max(ITEM_TITLE_MAX, "Keep the title shorter."),
    text: z.string().trim().max(ITEM_TEXT_MAX, "Keep it shorter."),
  }),
]);
export type ItemAction = z.infer<typeof itemActionSchema>;
export const removeNoteSchema = z.strictObject({ entryId: hexId });

/* ─────────────────────────────── responses ───────────────────────────── */

export interface VoiceInbox {
  /** The business these notes belong to, as the server sees it. */
  business: string;
  /** Whether the owner has others they could switch to. */
  hasOtherBusinesses: boolean;
  entries: VoiceEntry[];
}

export type SubmitOutcome =
  | { outcome: "entry"; business: string; entry: VoiceEntry }
  /** Nothing usable was heard. Nothing was saved. */
  | { outcome: "retry"; message: string };

export interface VoiceInboxResponse {
  inbox: VoiceInbox;
}
export interface VoiceEntryResponse {
  entry: VoiceEntry;
  /** Set when the change was saved but the matching task couldn't be. */
  warning?: string;
}
