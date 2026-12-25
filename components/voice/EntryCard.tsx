"use client";

import { Check, ChevronDown, Copy, Pencil, Sparkles, Trash2, Undo2, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { describeError, signedOut } from "@/components/account/api";
import { AiTag } from "@/components/analytics/parts";
import { SiteApiError } from "@/components/builder/api";
import { Card, dangerButton, Notice, TextAreaField, TextField } from "@/components/builder/fields";
import { cn, Spinner } from "@/components/ui";
import { ITEM_KINDS, ITEM_TEXT_MAX, ITEM_TITLE_MAX, KIND_LABELS, type ItemAction, type SubmitOutcome, type VoiceEntry, type VoiceItem } from "@/lib/voice/types";
import { voiceApi } from "./api";
import { Capture } from "./Capture";

/**
 * Buttons a thumb can hit, narrow enough for three to share a row on a phone.
 * Written out here because `cn` only joins classes: overriding another
 * button's padding or height with it doesn't reliably work.
 */
const action =
  "inline-flex h-11 items-center justify-center gap-1 rounded-full px-1.5 text-[14px] whitespace-nowrap sm:gap-1.5 sm:px-4 [&>svg]:shrink-0 " +
  "transition-[background-color,border-color,transform,opacity] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const approveButton = cn(action, "bg-accent font-semibold text-accent-fg hover:bg-accent-hover");
const plain = "border border-line bg-surface font-medium text-fg hover:border-line-strong hover:bg-surface-2";
const tap = cn(action, plain);
const iconButton = cn(
  "inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
  plain,
);
/** Three across on a phone, their own width from there up. */
const row = "flex flex-wrap gap-1.5 sm:gap-2 [&>button]:grow sm:[&>button]:grow-0";

export const when = (at: number) => new Date(at).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

interface Shared {
  onEntry: (entry: VoiceEntry) => void;
  onSignedOut: () => void;
  /** The note turned out to be gone, or changed elsewhere. */
  onStale: () => void;
}

function copyText(item: VoiceItem) {
  if (item.kind === "reply" || item.kind === "post") return item.text;
  return item.text ? `${item.title}\n${item.text}` : item.title;
}

function CopyButton({ item }: { item: VoiceItem }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(copyText(item));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <>
      <button type="button" className={approveButton} onClick={copy} aria-label={`Copy: ${item.title}`}>
        {copied ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
        {copied ? "Copied" : "Copy"}
      </button>
      <span role="status" className={cn("text-[13px] text-muted", copied !== false && "sr-only")}>
        {copied ? "Copied to the clipboard." : copied === false ? "Couldn’t copy. Select the text above instead." : ""}
      </span>
    </>
  );
}

function Editor({ item, onSave, onCancel, busy }: { item: VoiceItem; onSave: (title: string, text: string) => void; onCancel: () => void; busy: boolean }) {
  const [title, setTitle] = useState(item.title);
  const [text, setText] = useState(item.text);
  const first = useRef<HTMLFormElement>(null);
  useEffect(() => {
    first.current?.querySelector("input")?.focus();
  }, []);
  function save(event: FormEvent) {
    event.preventDefault();
    onSave(title, text);
  }
  return (
    <form
      ref={first}
      onSubmit={save}
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
      }}
      className="flex flex-col gap-3"
      aria-label={`Edit: ${item.title}`}
    >
      <TextField label="Title" value={title} maxLength={ITEM_TITLE_MAX} required onChange={(e) => setTitle(e.target.value)} />
      <TextAreaField label={item.kind === "post" ? "Post" : item.kind === "reply" ? "Reply" : "Details"} value={text} maxLength={ITEM_TEXT_MAX} rows={5} onChange={(e) => setText(e.target.value)} />
      <div className={row}>
        <button type="submit" className={approveButton} disabled={busy}>
          {busy && <Spinner />}
          Save changes
        </button>
        <button type="button" className={tap} onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Badge({ item }: { item: VoiceItem }) {
  const label = item.edited ? "Edited by you" : item.by === "rules" ? "From your words" : item.score === null ? "AI draft · not scored" : `AI draft · reviewer ${item.score}/5`;
  return <AiTag ai={item.by === "ai" && !item.edited} label={label} />;
}

function Item({ entryId, item, onEntry, onSignedOut, onStale }: { entryId: string; item: VoiceItem } & Shared) {
  const [busy, setBusy] = useState<ItemAction["action"] | null>(null);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const article = useRef<HTMLElement>(null);
  /** The button just pressed is usually gone afterwards: keep the keyboard on this item. */
  const refocus = () => window.requestAnimationFrame(() => article.current?.focus());

  async function run(change: ItemAction) {
    setBusy(change.action);
    setError(null);
    try {
      const out = await voiceApi.act(change);
      onEntry(out.entry);
      if (out.warning) setError(out.warning);
      setEditing(false);
      refocus();
    } catch (err) {
      if (signedOut(err)) return onSignedOut();
      if (err instanceof SiteApiError && err.status === 404) return onStale();
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }
  const mark = (action: "approve" | "dismiss" | "restore") => run({ entryId, itemId: item.id, action });
  const sendable = item.kind === "reply" || item.kind === "post";

  const button = (action: "approve" | "dismiss" | "restore", label: string, Icon: typeof Check, className = tap) => (
    <button type="button" className={className} onClick={() => mark(action)} disabled={busy !== null} aria-label={`${label}: ${item.title}`}>
      {busy === action ? <Spinner /> : <Icon className="size-4" aria-hidden="true" />}
      {label}
    </button>
  );
  const edit = (
    <button type="button" className={tap} onClick={() => setEditing(true)} disabled={busy !== null} aria-label={`Edit: ${item.title}`}>
      <Pencil className="size-4" aria-hidden="true" />
      Edit
    </button>
  );

  return (
    <li>
      <article
        ref={article}
        tabIndex={-1}
        aria-label={item.title}
        data-status={item.status}
        className={cn("rounded-2xl border p-3 outline-offset-2 sm:p-3.5", item.status === "approved" ? "border-accent/40 bg-accent-soft" : "border-line", item.status === "dismissed" && "border-dashed")}
      >
        {editing ? (
          <Editor item={item} busy={busy === "edit"} onCancel={() => (setEditing(false), refocus())} onSave={(title, text) => run({ entryId, itemId: item.id, action: "edit", title, text })} />
        ) : item.status === "dismissed" ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="min-w-0 text-[14px] text-muted">
              <span className="font-semibold">Dismissed:</span> <span className="line-through">{item.title}</span>
            </p>
            {button("restore", "Bring back", Undo2)}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h4 className="min-w-0 text-[16px] font-semibold break-words">{item.title}</h4>
              {item.priority && (
                <span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold tracking-wide uppercase", item.priority === "high" ? "border-danger/40 text-danger" : "border-line-strong text-muted")}>
                  {item.priority} priority
                </span>
              )}
            </div>
            {item.text && <p className="mt-1 text-[15px] break-words whitespace-pre-line">{item.text}</p>}
            <div className="mt-2">
              <Badge item={item} />
              {item.note && !item.edited && <p className="mt-1 text-[13px] break-words text-muted">Reviewer: {item.note}</p>}
            </div>
            {item.heard.length > 0 && (
              <details className="group mt-1.5 text-[13px]">
                <summary className="inline-flex min-h-8 cursor-pointer list-none items-center gap-1 rounded-md font-medium text-muted hover:text-fg [&::-webkit-details-marker]:hidden">
                  What you said
                  <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
                </summary>
                <ul className="mt-1 flex flex-col gap-1 rounded-xl bg-surface-2 p-3">
                  {item.heard.map((line, i) => (
                    <li key={i} className="break-words">
                      “{line}”
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {item.status === "approved" ? (
              <div className="mt-2.5">
                <p className="flex items-start gap-1.5 text-[14px] font-medium" role="status">
                  <Check className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden="true" />
                  {sendable ? `Approved. Nothing has been ${item.kind === "post" ? "posted" : "sent"}: copy it and ${item.kind === "post" ? "post" : "send"} it yourself.` : error ? "Approved." : "Approved and added to your Tasks."}
                </p>
                <div className={cn(row, "mt-2 items-center")}>
                  <CopyButton item={item} />
                  {edit}
                  {button("restore", "Undo", Undo2)}
                </div>
              </div>
            ) : (
              <div className={cn(row, "mt-2.5")}>
                {button("approve", "Approve", Check, approveButton)}
                {edit}
                {button("dismiss", "Dismiss", X)}
              </div>
            )}
          </>
        )}
        {error && (
          <div className="mt-2">
            <Notice tone="error">{error}</Notice>
          </div>
        )}
      </article>
    </li>
  );
}

function summary(entry: VoiceEntry) {
  if (entry.status === "needs_answer") return "Waiting for your answer";
  const waiting = entry.items.filter((i) => i.status === "pending").length;
  return waiting ? `${waiting} to review` : "All reviewed";
}

/** One note and everything made from it. */
export function EntryCard({
  entry,
  open,
  onToggle,
  onDeleted,
  onOutcome,
  ...shared
}: {
  entry: VoiceEntry;
  open: boolean;
  onToggle: () => void;
  onDeleted: (id: string) => void;
  onOutcome: (outcome: SubmitOutcome) => void;
} & Shared) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const heading = useId();
  const body = useId();
  const bin = useRef<HTMLButtonElement>(null);

  function keep() {
    setConfirming(false);
    setError(null);
    bin.current?.focus();
  }

  async function remove() {
    setDeleting(true);
    setError(null);
    try {
      await voiceApi.remove(entry.id);
      onDeleted(entry.id);
    } catch (err) {
      if (signedOut(err)) return shared.onSignedOut();
      if (err instanceof SiteApiError && err.status === 404) return onDeleted(entry.id);
      setError(describeError(err));
      setDeleting(false);
    }
  }

  async function answer(text: string) {
    try {
      const outcome = await voiceApi.answer(entry.id, text, "typed");
      if (outcome.outcome === "retry") return { retry: outcome.message };
      onOutcome(outcome);
      return {};
    } catch (err) {
      if (signedOut(err)) shared.onSignedOut();
      else if (err instanceof SiteApiError && (err.status === 404 || err.status === 409)) shared.onStale();
      return { error: describeError(err) };
    }
  }

  return (
    <Card className="min-w-0">
      <article aria-labelledby={heading} data-entry={entry.id}>
        <div className="flex items-start justify-between gap-2">
          <h2 id={heading} tabIndex={-1} className="min-w-0 text-[17px] font-semibold tracking-tight outline-offset-2">
            <button type="button" className="flex min-h-11 w-full items-center gap-2 rounded-md text-left" aria-expanded={open} aria-controls={body} onClick={onToggle}>
              <ChevronDown className={cn("size-4 shrink-0 transition-transform", !open && "-rotate-90")} aria-hidden="true" />
              <span className="min-w-0">
                <span className="block">Note from {when(entry.createdAt)}</span>
                <span className="block text-[13px] font-normal text-muted">
                  {entry.source === "speech" ? "Spoken" : "Typed"} · {summary(entry)}
                </span>
              </span>
            </button>
          </h2>
          <button ref={bin} type="button" className={iconButton} onClick={() => setConfirming(true)} aria-label={`Delete the note from ${when(entry.createdAt)}`}>
            <Trash2 className="size-4" aria-hidden="true" />
          </button>
        </div>

        {confirming && (
          <div
            className="mt-2 rounded-2xl border border-danger/40 p-3.5"
            role="group"
            aria-label="Delete this note?"
            onKeyDown={(e) => {
              if (e.key === "Escape" && !deleting) keep();
            }}
          >
            <p className="text-[14px] font-medium">Delete this note and everything made from it? This can’t be undone.</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={dangerButton} onClick={remove} disabled={deleting}>
                {deleting && <Spinner />}
                Delete note
              </button>
              <button type="button" className={tap} onClick={keep} disabled={deleting} autoFocus>
                Keep it
              </button>
            </div>
            {error && <p className="mt-2 text-[13px] font-medium text-danger">{error}</p>}
          </div>
        )}

        <div id={body} hidden={!open} className="mt-2 flex flex-col gap-4">
          <div className="rounded-2xl bg-surface-2 p-3.5 text-[14px]">
            <p className="text-[12px] font-semibold tracking-wide text-muted uppercase">Transcript</p>
            <p className="mt-1 break-words whitespace-pre-line">{entry.transcript}</p>
            {entry.question && (
              <p className="mt-2 border-t border-line pt-2">
                <span className="font-semibold">{entry.question}</span>
                {entry.answer && <span className="mt-1 block break-words">{entry.answer}</span>}
              </p>
            )}
          </div>

          {entry.status === "needs_answer" ? (
            <div>
              <h3 className="text-[16px] font-semibold">One quick question</h3>
              <p className="mt-1 mb-3 text-[15px]">{entry.question}</p>
              <Capture label="Your answer" submitLabel="Send answer" busyLabel="Working…" onSubmit={answer} />
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-1.5">
                <p className="flex items-start gap-1.5 text-[13px] font-medium">
                  {entry.mode === "ai" && <Sparkles className="mt-0.5 size-3.5 shrink-0 text-accent" aria-hidden="true" />}
                  {entry.label}
                </p>
                {entry.notes.map((note, i) => (
                  <p key={i} className="text-[13px] text-muted">
                    {note}
                  </p>
                ))}
              </div>
              {/* Side by side where there's room, so a note's drafts fit in about a screen. */}
              <div className="-mb-4 xl:columns-2 xl:gap-4">
                {ITEM_KINDS.map((kind) => {
                  const items = entry.items.filter((i) => i.kind === kind);
                  if (!items.length) return null;
                  return (
                    <section key={kind} aria-label={KIND_LABELS[kind]} className="mb-4 break-inside-avoid">
                      <h3 className="mb-2 text-[16px] font-semibold">{KIND_LABELS[kind]}</h3>
                      <ul className="flex flex-col gap-2.5">
                        {items.map((item) => (
                          <Item key={item.id} entryId={entry.id} item={item} {...shared} />
                        ))}
                      </ul>
                    </section>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </article>
    </Card>
  );
}
