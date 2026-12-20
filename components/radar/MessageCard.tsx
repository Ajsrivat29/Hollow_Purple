"use client";

import { AlertTriangle, BellOff, Check, Clock, Copy, ExternalLink, Pencil, Send, Trash2, Undo2, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { describeError, signedOut } from "@/components/account/api";
import { AiTag } from "@/components/analytics/parts";
import { SiteApiError } from "@/components/builder/api";
import { Card, Notice, TextAreaField } from "@/components/builder/fields";
import { cn, Spinner } from "@/components/ui";
import { DRAFT_MAX_CHARS, FLAG_TEXT, KIND_NAMES, SOURCE_NAMES, URGENCY_NAMES, type MessageAction, type MessageView, type RadarBoard, type SendResponse } from "@/lib/radar/types";
import { radarApi } from "./api";
import { ago, dollars, duration, when } from "./format";
import { buttonRow, mainButton, plainButton, quietButton } from "./styles";

export interface Shared {
  replyTo: string;
  now: number;
  onBoard: (board: RadarBoard, said?: string) => void;
  onSignedOut: () => void;
  /** The message turned out to be gone, or changed elsewhere. */
  onStale: (message: string) => void;
}

type Handoff = Extract<SendResponse, { outcome: "handoff" }>;
type Step = "idle" | "edit" | "snooze" | "confirm" | "delete";

export const senderName = (m: MessageView) => m.from.name ?? m.from.email ?? m.from.phone ?? "Someone";

function moneyLabel(m: MessageView): string | null {
  const { amount, basis, size } = m.triage.money;
  if (amount !== null) return `${dollars(amount)} ${basis === "your_price" ? "(your price)" : "(they wrote)"}`;
  if (m.triage.kind !== "lead" && m.triage.kind !== "booking") return null;
  return { large: "Could be large", medium: "Could be medium", small: "Likely small", none: null }[size];
}

function draftLabel(m: MessageView) {
  const draft = m.draft!;
  if (draft.by === "you") return "Written by you";
  if (draft.by === "rules") return "Plain draft";
  return `AI draft${draft.writer ? ` · ${draft.writer}` : ""} · ${draft.score === null ? "not scored" : `reviewer ${draft.score}/5`}`;
}

function goesTo(m: MessageView, replyTo: string): string {
  if (m.demo) return "Example message: Send only marks it answered. Nothing is emailed.";
  if (m.way === "email") return `Send emails ${m.from.email} from Essex Local. Their answer comes to ${replyTo}.`;
  if (m.way === "own_email") return `Send opens your own email app, addressed to ${m.from.email}.`;
  if (m.way === "gmail") return "Send opens this conversation in your Gmail. Reply Radar can’t send from your Gmail.";
  if (m.way === "text") return `Send opens your phone’s messages to ${m.from.phone}.`;
  return "No address was left, so Send gives you the reply to copy.";
}

function Pill({ strong, children }: { strong?: boolean; children: React.ReactNode }) {
  return (
    <span className={cn("rounded-full px-2.5 py-1 text-[12px] leading-none font-semibold", strong ? "bg-fg text-bg" : "bg-surface-2 text-fg")}>{children}</span>
  );
}

function Original({ message }: { message: MessageView }) {
  const [whole, setWhole] = useState(false);
  const long = message.body.length > 220 || message.body.split("\n").length > 4;
  const id = useId();
  return (
    <div>
      {message.subject && <p className="text-[14px] font-semibold break-words">{message.subject}</p>}
      <blockquote id={id} className={cn("border-l-2 border-line-strong pl-3 text-[14px] leading-relaxed break-words whitespace-pre-wrap text-muted", long && !whole && "line-clamp-3")}>
        {message.body}
      </blockquote>
      {long && (
        <button type="button" className={quietButton} aria-expanded={whole} aria-controls={id} onClick={() => setWhole(!whole)}>
          {whole ? "Show less" : "Show the whole message"}
        </button>
      )}
    </div>
  );
}

function Editor({ message, busy, onSave, onCancel }: { message: MessageView; busy: boolean; onSave: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(message.draft?.text ?? "");
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.querySelector("textarea")?.focus();
  }, []);
  function save(event: FormEvent) {
    event.preventDefault();
    onSave(text);
  }
  return (
    <form
      ref={form}
      onSubmit={save}
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
      }}
      className="flex flex-col gap-3"
      aria-label={`Edit the reply to ${senderName(message)}`}
    >
      <TextAreaField label="Your reply" value={text} maxLength={DRAFT_MAX_CHARS} rows={8} required onChange={(e) => setText(e.target.value)} />
      <div className={buttonRow}>
        <button type="submit" className={mainButton} disabled={busy || !text.trim()}>
          {busy && <Spinner />}
          Save reply
        </button>
        <button type="button" className={plainButton} onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** The reply, for the owner to send from their own app, and then say so. */
function HandoffPanel({ handoff, busy, onSent, onClose }: { handoff: Handoff; busy: boolean; onSent: () => void; onClose: () => void }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panel.current?.focus();
  }, []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(handoff.text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  const open = { own_email: "Open your email app", text: "Open your messages", gmail: "Open in Gmail", copy: null }[handoff.way];
  return (
    <div ref={panel} tabIndex={-1} role="group" aria-label="Send it yourself" className="flex flex-col gap-2 rounded-2xl border border-line-strong bg-surface-2 p-3 outline-none">
      <p className="text-[14px]">
        {handoff.way === "gmail" ? "Copy the reply, open the conversation in Gmail and paste it there." : handoff.way === "copy" ? "Copy the reply and send it however you reach them." : "Open your app with the reply filled in, and send it from there."}{" "}
        Then tap “I sent it”.
      </p>
      <div className={buttonRow}>
        {handoff.href && open && (
          <a className={mainButton} href={handoff.href} {...(handoff.way === "gmail" ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
            <ExternalLink className="size-4" aria-hidden="true" />
            {open}
          </a>
        )}
        <button type="button" className={handoff.href ? plainButton : mainButton} onClick={copy}>
          {copied ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
          {copied ? "Copied" : "Copy reply"}
        </button>
        <button type="button" className={plainButton} onClick={onSent} disabled={busy}>
          {busy ? <Spinner /> : <Check className="size-4" aria-hidden="true" />}I sent it
        </button>
        <button type="button" className={plainButton} onClick={onClose} disabled={busy}>
          Not yet
        </button>
      </div>
      <p role="status" className={cn("text-[13px] text-muted", copied !== false && "sr-only")}>
        {copied ? "Reply copied." : copied === false ? "Couldn’t copy. Select the reply above instead." : ""}
      </p>
    </div>
  );
}

/** One message and the reply to it. A `folded` one starts as a few lines, so a full inbox stays short. */
export function MessageCard({ message, rank, folded = false, replyTo, now, onBoard, onSignedOut, onStale }: { message: MessageView; rank: number | null; folded?: boolean } & Shared) {
  /** What the owner chose; until then, a message that moves to the top opens by itself. */
  const [chosen, setChosen] = useState<boolean | null>(null);
  const unfolded = chosen ?? !folded;
  const [step, setStep] = useState<Step>("idle");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [handoff, setHandoff] = useState<Handoff | null>(null);
  const article = useRef<HTMLElement>(null);
  const heading = useId();
  const who = senderName(message);
  const spam = message.triage.kind === "spam";
  const asleep = message.snoozedUntil !== null && message.snoozedUntil > now;
  const sending = message.status === "sending";
  const locked = busy !== null || sending;
  const money = moneyLabel(message);
  const refocus = () => window.requestAnimationFrame(() => article.current?.focus({ preventScroll: true }));

  async function attempt(name: string, work: () => Promise<void>) {
    setBusy(name);
    setError(null);
    try {
      await work();
    } catch (err) {
      if (signedOut(err)) return onSignedOut();
      if (err instanceof SiteApiError && (err.status === 404 || err.status === 409)) {
        setStep("idle");
        setHandoff(null);
        return onStale(err.status === 404 ? "That message isn’t here any more, so here is the latest." : err.message);
      }
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }

  const act = (change: MessageAction, said: string) =>
    attempt(change.action, async () => {
      const { board } = await radarApi.act(change);
      setStep("idle");
      setHandoff(null);
      onBoard(board, said);
      refocus();
    });

  /** A flagged reply takes a second tap, after the reasons are in front of the owner. */
  function tapSend() {
    if (message.flags.length && step !== "confirm") return setStep("confirm");
    void attempt("send", async () => {
      const result = await radarApi.send(message.id, message.version, message.flags.length > 0);
      setStep("idle");
      if (result.outcome === "sent") onBoard(result.board, message.demo ? `Marked as answered: ${who}. It was an example, so nothing was emailed.` : `Reply sent to ${who}.`);
      else setHandoff(result);
    });
  }

  const button = (name: string, label: string, Icon: typeof Send, onClick: () => void, extra: { className?: string; disabled?: boolean; expanded?: boolean } = {}) => (
    <button type="button" className={extra.className ?? plainButton} onClick={onClick} disabled={locked || extra.disabled} aria-label={`${label}: ${who}`} aria-expanded={extra.expanded}>
      {busy === name ? <Spinner /> : <Icon className="size-4" aria-hidden="true" />}
      {label}
    </button>
  );

  return (
    <Card>
      <article ref={article} tabIndex={-1} aria-labelledby={heading} data-message={message.id} data-kind={message.triage.kind} className="flex flex-col gap-3 outline-none">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <Pill strong={message.triage.kind === "complaint" || message.triage.kind === "lead"}>{KIND_NAMES[message.triage.kind]}</Pill>
              {!spam && <Pill>{URGENCY_NAMES[message.triage.urgency]}</Pill>}
              {money && <Pill>{money}</Pill>}
              {message.demo && <Pill>Example</Pill>}
              {!unfolded && message.flags.length > 0 && <Pill>Needs a careful look</Pill>}
            </div>
            <h3 id={heading} className="text-[17px] font-semibold tracking-tight break-words">
              {rank !== null && <span className="mr-1.5 text-muted">{rank}.</span>}
              {who}
            </h3>
            <p className="text-[12px] text-muted">
              {SOURCE_NAMES[message.source]} · <time dateTime={new Date(message.receivedAt).toISOString()} title={when(message.receivedAt)}>{ago(message.receivedAt, now)}</time>
              {message.triage.by === "rules" && message.checked ? " · sorted by plain rules" : ""}
            </p>
            {!unfolded && <p className="line-clamp-1 text-[14px] break-words text-muted">{message.subject ?? message.body}</p>}
          </div>
          {folded && (
            <button type="button" className={plainButton} aria-expanded={unfolded} aria-label={`${unfolded ? "Close" : "Open"}: ${who}`} onClick={() => setChosen(!unfolded)}>
              {unfolded ? "Close" : "Open"}
            </button>
          )}
        </div>

        {unfolded && (
          <>
            <Original message={message} />

            {message.flags.length > 0 && (
              <ul className="flex flex-col gap-1 rounded-2xl border border-line-strong bg-surface-2 p-3 text-[13px] leading-snug" aria-label="Check before sending">
                {message.flags.map((flag) => (
                  <li key={flag} className="flex gap-2">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                    {FLAG_TEXT[flag]}
                  </li>
                ))}
              </ul>
            )}

            {step === "edit" ? (
              <Editor message={message} busy={busy === "edit"} onCancel={() => { setStep("idle"); refocus(); }} onSave={(text) => act({ id: message.id, action: "edit", text }, "Reply saved.")} />
            ) : message.draft ? (
              <div className="flex flex-col gap-1.5">
                <AiTag ai={message.draft.by === "ai"} label={draftLabel(message)} />
                {message.draft.note && <p className="text-[13px] text-muted">{message.draft.by === "ai" ? `Reviewer: ${message.draft.note}` : message.draft.note}</p>}
                <p className="rounded-2xl border border-line p-3 text-[15px] leading-relaxed break-words whitespace-pre-wrap" data-testid="draft">
                  {message.draft.text}
                </p>
                {message.editWarnings.length > 0 && <p className="text-[13px] font-medium">Your reply includes {message.editWarnings.join(" and ")}. Check that before sending.</p>}
                {!message.checked && <p className="text-[13px] text-muted">“Check now” will write this again in your approved voice.</p>}
              </div>
            ) : (
              <p className="text-[13px] text-muted">{spam ? "No reply drafted: answering spam only shows the address works." : "Not sorted yet. Tap “Check now” for a draft, or write your own."}</p>
            )}

            {error && <Notice tone="error">{error}</Notice>}

            {step !== "edit" &&
              (handoff ? (
                <HandoffPanel handoff={handoff} busy={busy === "sent_myself"} onClose={() => { setHandoff(null); refocus(); }} onSent={() => act({ id: message.id, action: "sent_myself", version: message.version }, `Marked as answered: ${who}.`)} />
              ) : step === "confirm" ? (
                <div role="group" aria-label="Confirm sending" className="flex flex-col gap-2 rounded-2xl border border-line-strong p-3">
                  <p className="text-[14px] font-medium">Check the points above against your reply. Send it as written?</p>
                  <div className={buttonRow}>
                    <button type="button" className={mainButton} onClick={tapSend} disabled={locked}>
                      {busy === "send" ? <Spinner /> : <Send className="size-4" aria-hidden="true" />}
                      Send anyway
                    </button>
                    <button type="button" className={plainButton} onClick={() => { setStep("idle"); refocus(); }} disabled={locked} autoFocus>
                      Back
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  <div className={buttonRow}>
                    {button("send", sending ? "Sending" : "Send", Send, tapSend, { className: mainButton, disabled: !message.draft })}
                    {button("edit", message.draft ? "Edit" : "Write", Pencil, () => setStep("edit"))}
                    {asleep
                      ? button("wake", "Wake", Undo2, () => act({ id: message.id, action: "wake" }, `Back on the list: ${who}.`))
                      : button("snooze", "Snooze", Clock, () => setStep(step === "snooze" ? "idle" : "snooze"), { expanded: step === "snooze" })}
                  </div>
                  {step === "snooze" && (
                    <div role="group" aria-label="Snooze until" className={buttonRow}>
                      {(
                        [
                          ["later", "In 3 hours"],
                          ["tomorrow", "Tomorrow 8 AM"],
                          ["next_week", "Next Monday"],
                        ] as const
                      ).map(([until, label]) => (
                        <button key={until} type="button" className={plainButton} disabled={locked} onClick={() => act({ id: message.id, action: "snooze", until }, `Snoozed: ${who}.`)}>
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                  {message.draft && <p className="text-[12px] leading-snug text-muted">{goesTo(message, replyTo)}</p>}
                  <div className="flex flex-wrap items-center gap-1">
                    {spam && (
                      <button type="button" className={quietButton} disabled={locked} onClick={() => act({ id: message.id, action: "not_spam" }, `Moved up: ${who} isn’t spam.`)}>
                        <BellOff className="size-4" aria-hidden="true" />
                        Not spam
                      </button>
                    )}
                    <button type="button" className={quietButton} disabled={locked} aria-label={`Dismiss: ${who}`} onClick={() => act({ id: message.id, action: "dismiss" }, `Dismissed: ${who}.`)}>
                      <X className="size-4" aria-hidden="true" />
                      Dismiss
                    </button>
                    {step === "delete" ? (
                      <>
                        <button
                          type="button"
                          className={cn(quietButton, "text-danger")}
                          disabled={locked}
                          onClick={() => attempt("delete", async () => onBoard((await radarApi.remove(message.id)).board, "Message deleted."))}
                        >
                          Delete for good
                        </button>
                        <button type="button" className={quietButton} onClick={() => setStep("idle")} autoFocus>
                          Keep it
                        </button>
                      </>
                    ) : (
                      <button type="button" className={quietButton} disabled={locked} aria-label={`Delete: ${who}`} onClick={() => setStep("delete")}>
                        <Trash2 className="size-4" aria-hidden="true" />
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              ))}
          </>
        )}
      </article>
    </Card>
  );
}

/** One answered or dismissed message, kept short. */
export function DoneRow({ message, now, onBoard, onSignedOut, onStale }: { message: MessageView } & Shared) {
  const [busy, setBusy] = useState(false);
  const who = senderName(message);
  async function run(work: () => Promise<{ board: RadarBoard }>, said: string) {
    setBusy(true);
    try {
      onBoard((await work()).board, said);
    } catch (err) {
      if (signedOut(err)) return onSignedOut();
      onStale(describeError(err));
    } finally {
      setBusy(false);
    }
  }
  const how = { email: "emailed", own_app: "sent from your app", gmail: "answered in Gmail", demo: "example, not emailed" } as const;
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 border-t border-line py-2 first:border-t-0">
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-semibold break-words">
          {who} <span className="font-normal text-muted">· {KIND_NAMES[message.triage.kind]}</span>
        </p>
        <p className="text-[12px] text-muted">
          {message.status === "sent" && message.sentAt !== null
            ? `Replied after ${duration(message.sentAt - message.receivedAt)}${message.sentVia ? ` · ${how[message.sentVia]}` : ""} · ${ago(message.sentAt, now)}`
            : "Dismissed"}
        </p>
      </div>
      {message.status === "dismissed" && (
        <button type="button" className={quietButton} disabled={busy} aria-label={`Bring back: ${who}`} onClick={() => run(() => radarApi.act({ id: message.id, action: "reopen" }), `Back on the list: ${who}.`)}>
          <Undo2 className="size-4" aria-hidden="true" />
          Bring back
        </button>
      )}
      <button type="button" className={quietButton} disabled={busy} aria-label={`Delete: ${who}`} onClick={() => run(() => radarApi.remove(message.id), "Message deleted.")}>
        <Trash2 className="size-4" aria-hidden="true" />
        Delete
      </button>
    </li>
  );
}
