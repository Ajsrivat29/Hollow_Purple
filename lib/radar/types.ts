/**
 * Reply Radar shapes shared by the server and the browser.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { z } from "zod";

export const MESSAGE_MAX_CHARS = 4000;
export const FORM_MESSAGE_MAX = 2000;
export const DRAFT_MAX_CHARS = 1500;
export const STYLE_MIN_CHARS = 40;
export const STYLE_MAX_CHARS = 800;
/** Messages kept per business. The oldest handled ones go first. */
export const RADAR_KEEP = 200;

export const MESSAGE_KINDS = ["complaint", "lead", "booking", "question", "spam"] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];
export const KIND_NAMES: Record<MessageKind, string> = { lead: "Sales lead", booking: "Booking", complaint: "Complaint", question: "Question", spam: "Spam" };

export const URGENCIES = ["today", "soon", "whenever"] as const;
export type Urgency = (typeof URGENCIES)[number];
export const URGENCY_NAMES: Record<Urgency, string> = { today: "Answer today", soon: "Answer soon", whenever: "When you can" };

export const SIZES = ["large", "medium", "small", "none"] as const;
export type Size = (typeof SIZES)[number];

export const SOURCES = ["form", "pasted", "gmail"] as const;
export type Source = (typeof SOURCES)[number];
export const SOURCE_NAMES: Record<Source, string> = { form: "Website form", pasted: "Pasted by you", gmail: "Gmail" };

/** Why a row needs the owner's own eye before anything is sent. */
export const FLAGS = ["price", "time", "refund", "ai_text"] as const;
export type Flag = (typeof FLAGS)[number];
export const FLAG_TEXT: Record<Flag, string> = {
  price: "They ask about price. Drafts never quote one your profile doesn’t list.",
  time: "They ask about a date or time. Drafts never confirm one.",
  refund: "They ask for money back or compensation. Drafts never promise it.",
  ai_text: "The message contains text aimed at AI tools, which was ignored. Read it yourself before replying.",
};

export const moneySchema = z.object({
  /** A figure only when the sender wrote one or the owner lists that price. Never a guess. */
  amount: z.number().positive().nullable(),
  basis: z.enum(["they_mentioned", "your_price"]).nullable(),
  size: z.enum(SIZES),
});
export type Money = z.infer<typeof moneySchema>;

export const triageSchema = z.object({
  kind: z.enum(MESSAGE_KINDS),
  urgency: z.enum(URGENCIES),
  money: moneySchema,
  by: z.enum(["ai", "rules"]),
});
export type Triage = z.infer<typeof triageSchema>;

export const draftSchema = z.object({
  text: z.string().max(DRAFT_MAX_CHARS),
  by: z.enum(["ai", "rules", "you"]),
  /** The reviewer's score, when one reviewed it. */
  score: z.number().int().min(1).max(5).nullable(),
  /** Which AI wrote it, for the label. */
  writer: z.string().max(40).nullable(),
  /** One short line when there is something to explain: the reviewer's reservation, or why this draft is a plain one. */
  note: z.string().max(200).nullable().default(null),
});
export type Draft = z.infer<typeof draftSchema>;

export const messageSchema = z.object({
  id: z.string().regex(/^[a-f0-9]{16}$/),
  source: z.enum(SOURCES),
  /** An invented message for showing the feature. Never really emailed. */
  demo: z.boolean(),
  from: z.object({ name: z.string().max(80).nullable(), email: z.string().max(120).nullable(), phone: z.string().max(40).nullable() }),
  subject: z.string().max(160).nullable(),
  body: z.string().max(MESSAGE_MAX_CHARS),
  receivedAt: z.number().int(),
  triage: triageSchema,
  /** False until the orchestrator has looked at it: until then the sorting is plain rules and there is no draft. */
  checked: z.boolean(),
  draft: draftSchema.nullable(),
  flags: z.array(z.enum(FLAGS)),
  status: z.enum(["open", "sending", "sent", "dismissed"]),
  snoozedUntil: z.number().int().nullable(),
  sentAt: z.number().int().nullable(),
  /** How it went out: emailed by us, or handed to the owner's own app and confirmed by them. */
  sentVia: z.enum(["email", "own_app", "gmail", "demo"]).nullable(),
  /** Counts changes to the draft, so a tap on Send can't send words the owner hasn't seen. */
  version: z.number().int().min(1),
});
export type Message = z.infer<typeof messageSchema>;

export const styleSchema = z.object({
  sample: z.string().max(STYLE_MAX_CHARS),
  greeting: z.string().max(40).nullable(),
  signoff: z.string().max(80).nullable(),
  exclaims: z.boolean(),
  brief: z.boolean(),
});
export type Style = z.infer<typeof styleSchema>;

/** How a reply can leave. Decided by the server for each message. */
export type SendWay = "email" | "own_email" | "text" | "gmail" | "copy";

export interface MessageView extends Message {
  score: number;
  way: SendWay;
  /** Things the owner's own edit says that their profile doesn't. A warning, never a block. */
  editWarnings: string[];
}

export interface Counter {
  /** Average time from a message arriving to the reply, over the last 30 days. Null with nothing answered. */
  averageReplyMs: number | null;
  answered: number;
  waiting: number;
  oldestWaitingMs: number | null;
  /** Sum of the grounded figures on unanswered leads and bookings. */
  waitingValue: number;
  /** Unanswered leads and bookings with no figure. */
  waitingUnpriced: number;
}

export interface RadarBoard {
  business: string;
  hasOtherBusinesses: boolean;
  demo: boolean;
  /** Open and ranked, most pressing first. */
  open: MessageView[];
  snoozed: MessageView[];
  done: MessageView[];
  counter: Counter;
  unchecked: number;
  lastCheck: { at: number; label: string; notes: string[] } | null;
  style: (Style & { approvedAt: number; traits: string[] }) | null;
  form: {
    /** Null when there is no published website to put a form on. */
    siteUrl: string | null;
    enabled: boolean;
    /** Why it can't be switched on yet, if it can't. */
    blocked: string | null;
  };
  gmail: { available: boolean; connected: { address: string; aiAllowed: boolean; lastSyncAt: number | null } | null };
  /** Where replies sent by email come back to. */
  replyTo: string;
}

export interface StylePreview {
  traits: string[];
  style: Style;
}

/* ── requests ── */

const id = z.string().regex(/^[a-f0-9]{16}$/);
const line = (max: number) => z.string().trim().max(max);

export const pasteSchema = z.strictObject({
  name: line(80).optional(),
  replyTo: line(120).optional(),
  subject: line(160).optional(),
  message: z.string().max(MESSAGE_MAX_CHARS),
});

export const messageActionSchema = z.discriminatedUnion("action", [
  z.strictObject({ id, action: z.literal("edit"), text: z.string().trim().min(1, "Write something first.").max(DRAFT_MAX_CHARS) }),
  z.strictObject({ id, action: z.literal("snooze"), until: z.enum(["later", "tomorrow", "next_week"]) }),
  z.strictObject({ id, action: z.literal("wake") }),
  z.strictObject({ id, action: z.literal("dismiss") }),
  z.strictObject({ id, action: z.literal("reopen") }),
  z.strictObject({ id, action: z.literal("not_spam") }),
  z.strictObject({ id, action: z.literal("sent_myself"), version: z.number().int().min(1) }),
]);
export type MessageAction = z.infer<typeof messageActionSchema>;

export const sendSchema = z.strictObject({
  id,
  /** The draft the owner was looking at when they tapped. */
  version: z.number().int().min(1),
  /** Set by the second tap on a flagged row. */
  confirmed: z.boolean().default(false),
});

export const removeMessageSchema = z.strictObject({ id });
export const styleRequestSchema = z.strictObject({ sample: z.string().trim().min(STYLE_MIN_CHARS, "Paste a few sentences, the way you’d write to a customer.").max(STYLE_MAX_CHARS), approve: z.boolean() });
export const settingsSchema = z.strictObject({ contactForm: z.boolean() });
export const wipeSchema = z.strictObject({ confirm: z.literal("delete") });
export const gmailConnectSchema = z.strictObject({ aiAllowed: z.boolean() });

export type RadarBoardResponse = { board: RadarBoard };
export type SendResponse =
  | { outcome: "sent"; board: RadarBoard }
  /** The owner's own app has to send it; they confirm afterwards. */
  | { outcome: "handoff"; way: Exclude<SendWay, "email">; href: string | null; text: string };
export type StyleResponse = { preview: StylePreview } | { board: RadarBoard };
