"use client";

import { Mic, SendHorizontal, Square } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import { Notice, primaryButton, textareaClass } from "@/components/builder/fields";
import { cn, Spinner } from "@/components/ui";
import { VOICE_MAX_CHARS, VOICE_MAX_SECONDS, type VoiceEntry } from "@/lib/voice/types";
import { smallButton } from "@/components/analytics/parts";
import { useDictation, useSpeechSupported } from "./useDictation";

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

interface Props {
  /** What the box is for, e.g. "Your note". */
  label: string;
  micLabel: string;
  submitLabel: string;
  busyLabel: string;
  /** Resolves to a friendly "try again" message, or null once the words have been used. */
  onSubmit: (text: string, source: VoiceEntry["source"]) => Promise<{ retry?: string; error?: string }>;
}

/**
 * Talk or type. What was heard lands in an ordinary text box, so it can be read
 * and fixed before anything happens with it.
 */
export function Capture({ label, micLabel, submitLabel, busyLabel, onSubmit }: Props) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recorded, setRecorded] = useState(false);
  const spoken = useRef(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const supported = useSpeechSupported();
  const mic = useDictation({
    maxSeconds: VOICE_MAX_SECONDS,
    onSentence: (sentence) => {
      spoken.current = true;
      setText((old) => `${old}${old && !old.endsWith(" ") ? " " : ""}${sentence}`.slice(0, VOICE_MAX_CHARS));
    },
  });

  // While talking, keep the newest words in view.
  useEffect(() => {
    if (mic.listening && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [mic.listening, text]);

  function toggle() {
    if (mic.listening) return mic.stop();
    setRetry(null);
    setError(null);
    setRecorded(true);
    mic.start();
  }

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (busy || mic.listening) return;
    setBusy(true);
    setRetry(null);
    setError(null);
    const out = await onSubmit(text, spoken.current ? "speech" : "typed");
    setBusy(false);
    if (out.retry) {
      setRetry(out.retry);
      box.current?.focus();
    } else if (out.error) {
      // The words stay in the box, so nothing has to be said twice.
      setError(out.error);
    } else {
      setText("");
      spoken.current = false;
    }
  }

  function keys(event: KeyboardEvent) {
    if (event.key === "Escape" && mic.listening) {
      event.preventDefault();
      mic.stop();
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void submit();
  }

  // Said aloud to screen readers only at the moments that matter, not every second.
  const announcement = !mic.listening
    ? recorded
      ? "Stopped listening."
      : ""
    : mic.secondsLeft <= 10
      ? "Ten seconds left."
      : `Listening, for up to ${VOICE_MAX_SECONDS} seconds. Press Escape to stop.`;

  return (
    <form onSubmit={submit} onKeyDown={keys} className="flex flex-col gap-3">
      {supported !== false ? (
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={toggle}
            disabled={busy || supported === null}
            aria-pressed={mic.listening}
            aria-label={mic.listening ? "Stop recording" : micLabel}
            className={cn(
              "flex size-[72px] shrink-0 items-center justify-center rounded-full shadow-soft transition-[background-color,transform] active:scale-95 disabled:opacity-50",
              "focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-accent",
              mic.listening ? "bg-danger text-white" : "bg-accent text-accent-fg hover:bg-accent-hover",
            )}
          >
            {mic.listening ? <Square className="size-7 fill-current" aria-hidden="true" /> : <Mic className="size-8" aria-hidden="true" />}
          </button>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-semibold">{mic.listening ? "Listening… tap to stop" : micLabel}</p>
            <p className="text-[13px] text-muted tabular-nums">{mic.listening ? `${clock(mic.secondsLeft)} left` : `Up to ${VOICE_MAX_SECONDS} seconds`}</p>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-300 ease-linear"
                style={{ width: mic.listening ? `${((VOICE_MAX_SECONDS - mic.secondsLeft) / VOICE_MAX_SECONDS) * 100}%` : "0%" }}
              />
            </div>
          </div>
        </div>
      ) : (
        <Notice>This browser can’t turn speech into text. Type your note instead.</Notice>
      )}
      <p role="status" className="sr-only">
        {announcement}
      </p>

      {mic.listening && (
        <div className="rounded-2xl bg-fg p-3.5 text-bg" data-testid="captions">
          <p className="text-[11px] font-semibold tracking-wide uppercase opacity-70">Live captions</p>
          {/* Deliberately not a live region: a screen reader reading these aloud would talk into the microphone. */}
          <p className="mt-1 min-h-[1.5em] text-[16px] leading-snug break-words">{mic.caption || <span className="opacity-60">Start talking…</span>}</p>
        </div>
      )}
      {mic.problem && !mic.listening && <Notice tone="warn">{mic.problem}</Notice>}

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
          readOnly={mic.listening}
          disabled={busy}
          aria-describedby={`${id}-hint`}
          placeholder={supported === false ? "Type what happened today…" : "Your words appear here. You can also just type."}
          onChange={(e) => {
            setText(e.target.value);
            setRetry(null);
            if (!e.target.value) spoken.current = false;
          }}
        />
        <p id={`${id}-hint`} className="flex justify-between gap-3 text-[12px] text-muted">
          <span>Read it over and fix anything that was misheard.</span>
          <span className="tabular-nums">
            {text.length}/{VOICE_MAX_CHARS}
          </span>
        </p>
      </div>

      {retry && <Notice tone="warn">{retry}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}

      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className={cn(primaryButton, "flex-1 sm:flex-none")} disabled={busy || mic.listening}>
          {busy ? <Spinner /> : <SendHorizontal className="size-4" aria-hidden="true" />}
          {busy ? busyLabel : submitLabel}
        </button>
        {text && !busy && !mic.listening && (
          <button
            type="button"
            className={cn(smallButton, "h-11")}
            onClick={() => {
              setText("");
              setRetry(null);
              spoken.current = false;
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
