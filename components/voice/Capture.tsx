"use client";

import { SendHorizontal } from "lucide-react";
import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import { Notice, primaryButton, textareaClass } from "@/components/builder/fields";
import { cn, Spinner } from "@/components/ui";
import { VOICE_MAX_CHARS } from "@/lib/voice/types";
import { smallButton } from "@/components/analytics/parts";

interface Props {
  /** What the box is for, e.g. "Your note". */
  label: string;
  submitLabel: string;
  busyLabel: string;
  /** Resolves to a friendly "try again" message, or null once the words have been used. */
  onSubmit: (text: string) => Promise<{ retry?: string; error?: string }>;
}

/** A typed note. Speaking one is Amicable's job: the browser only lets one thing listen at a time. */
export function Capture({ label, submitLabel, busyLabel, onSubmit }: Props) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const id = useId();

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (busy) return;
    setBusy(true);
    setRetry(null);
    setError(null);
    const out = await onSubmit(text);
    setBusy(false);
    if (out.retry) {
      setRetry(out.retry);
      box.current?.focus();
    } else if (out.error) {
      // The words stay in the box, so nothing has to be typed twice.
      setError(out.error);
    } else setText("");
  }

  function keys(event: KeyboardEvent) {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void submit();
  }

  return (
    <form onSubmit={submit} onKeyDown={keys} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-[13px] font-semibold">
          {label}
        </label>
        <textarea
          id={id}
          ref={box}
          className={cn(textareaClass, "min-h-28")}
          value={text}
          maxLength={VOICE_MAX_CHARS}
          disabled={busy}
          aria-describedby={`${id}-hint`}
          placeholder="Type what happened today…"
          onChange={(e) => {
            setText(e.target.value);
            setRetry(null);
          }}
        />
        <p id={`${id}-hint`} className="text-right text-[12px] text-muted tabular-nums">
          {text.length}/{VOICE_MAX_CHARS}
        </p>
      </div>

      {retry && <Notice tone="warn">{retry}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}

      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className={cn(primaryButton, "flex-1 sm:flex-none")} disabled={busy}>
          {busy ? <Spinner /> : <SendHorizontal className="size-4" aria-hidden="true" />}
          {busy ? busyLabel : submitLabel}
        </button>
        {text && !busy && (
          <button
            type="button"
            className={cn(smallButton, "h-11")}
            onClick={() => {
              setText("");
              setRetry(null);
              box.current?.focus();
            }}
          >
            Clear
          </button>
        )}
      </div>
      {busy && (
        <p role="status" className="text-[13px] text-muted">
          Planning, writing and checking. This usually takes a few seconds.
        </p>
      )}
    </form>
  );
}
