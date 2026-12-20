"use client";

import { ClipboardPaste } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { describeError, signedOut } from "@/components/account/api";
import { SiteApiError } from "@/components/builder/api";
import { Card, Notice, TextAreaField, TextField } from "@/components/builder/fields";
import { Spinner } from "@/components/ui";
import { MESSAGE_MAX_CHARS, type RadarBoard } from "@/lib/radar/types";
import { radarApi } from "./api";
import { buttonRow, mainButton, plainButton } from "./styles";

/** For a message that arrived somewhere Reply Radar can't see: a text, a DM, a note by the till. */
export function PasteForm({ onBoard, onSignedOut, onClose }: { onBoard: (board: RadarBoard, said?: string) => void; onSignedOut: () => void; onClose: () => void }) {
  const [message, setMessage] = useState("");
  const [name, setName] = useState("");
  const [replyTo, setReplyTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field: string; message: string } | null>(null);
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    form.current?.querySelector("textarea")?.focus();
  }, []);

  async function add(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { board } = await radarApi.paste({ message, ...(name.trim() ? { name } : {}), ...(replyTo.trim() ? { replyTo } : {}) });
      onBoard(board, "Message added. Tap “Check now” to sort it and draft a reply.");
      onClose();
    } catch (err) {
      if (signedOut(err)) return onSignedOut();
      const field = err instanceof SiteApiError ? (err.fields[0]?.path ?? "") : "";
      setError({ field, message: describeError(err) });
      setBusy(false);
    }
  }

  return (
    <Card>
      <form
        ref={form}
        onSubmit={add}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
        }}
        className="flex flex-col gap-3"
        aria-labelledby="paste-title"
      >
        <h2 id="paste-title" className="flex items-center gap-2 text-[17px] font-semibold tracking-tight">
          <ClipboardPaste className="size-4 text-accent" aria-hidden="true" />
          Paste a message
        </h2>
        <TextAreaField
          label="Their message"
          value={message}
          rows={5}
          required
          maxLength={MESSAGE_MAX_CHARS}
          onChange={(e) => setMessage(e.target.value)}
          {...(error?.field === "message" ? { error: error.message } : {})}
        />
        <TextField label="Their name" optional value={name} maxLength={80} autoComplete="off" onChange={(e) => setName(e.target.value)} />
        <TextField
          label="Their email or phone"
          optional
          value={replyTo}
          maxLength={120}
          autoComplete="off"
          hint="So the reply knows where to go."
          onChange={(e) => setReplyTo(e.target.value)}
          {...(error?.field === "replyTo" ? { error: error.message } : {})}
        />
        {error && error.field !== "message" && error.field !== "replyTo" && <Notice tone="error">{error.message}</Notice>}
        <div className={buttonRow}>
          <button type="submit" className={mainButton} disabled={busy || !message.trim()}>
            {busy && <Spinner />}
            Add message
          </button>
          <button type="button" className={plainButton} onClick={onClose} disabled={busy}>
            Cancel
          </button>
        </div>
      </form>
    </Card>
  );
}
