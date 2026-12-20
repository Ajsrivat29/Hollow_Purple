"use client";

import { PenLine } from "lucide-react";
import { useState, type FormEvent } from "react";

import { describeError, signedOut } from "@/components/account/api";
import { Card, Notice, TextAreaField } from "@/components/builder/fields";
import { Spinner } from "@/components/ui";
import { STYLE_MAX_CHARS, STYLE_MIN_CHARS, type RadarBoard, type StylePreview } from "@/lib/radar/types";
import { radarApi } from "./api";
import { buttonRow, mainButton, plainButton } from "./styles";

function Traits({ traits }: { traits: string[] }) {
  return (
    <ul className="list-disc pl-5 text-[14px] leading-relaxed">
      {traits.map((t) => (
        <li key={t}>{t}</li>
      ))}
    </ul>
  );
}

/**
 * The owner's way of writing, learned from a short sample. Nothing is kept
 * until they have seen what was picked up and approved it.
 */
export function OwnerVoice({ style, onBoard, onSignedOut }: { style: RadarBoard["style"]; onBoard: (board: RadarBoard, said?: string) => void; onSignedOut: () => void }) {
  const [editing, setEditing] = useState(false);
  const [sample, setSample] = useState("");
  const [preview, setPreview] = useState<StylePreview | null>(null);
  const [busy, setBusy] = useState<"preview" | "approve" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function attempt(name: NonNullable<typeof busy>, work: () => Promise<void>) {
    setBusy(name);
    setError(null);
    try {
      await work();
    } catch (err) {
      if (signedOut(err)) return onSignedOut();
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }

  function show(event: FormEvent) {
    event.preventDefault();
    void attempt("preview", async () => {
      const result = await radarApi.style(sample, false);
      if ("preview" in result) setPreview(result.preview);
    });
  }

  const approve = () =>
    attempt("approve", async () => {
      const result = await radarApi.style(sample, true);
      if ("board" in result) {
        setEditing(false);
        setPreview(null);
        onBoard(result.board, "Voice approved. “Check now” writes waiting drafts again in it.");
      }
    });

  return (
    <Card>
      <h2 className="flex items-center gap-2 text-[17px] font-semibold tracking-tight">
        <PenLine className="size-4 text-accent" aria-hidden="true" />
        Your voice
      </h2>
      {style && !editing ? (
        <div className="mt-2 flex flex-col gap-3">
          <p className="text-[14px] text-muted">Drafts follow the sample you approved. It guides the wording only; no facts are taken from it.</p>
          <Traits traits={style.traits} />
          <details className="text-[13px]">
            <summary className="cursor-pointer font-medium text-muted">Show the sample</summary>
            <p className="mt-2 rounded-2xl border border-line p-3 break-words whitespace-pre-wrap">{style.sample}</p>
          </details>
          <div className={buttonRow}>
            <button type="button" className={plainButton} onClick={() => { setSample(style.sample); setEditing(true); }}>
              Change
            </button>
            <button type="button" className={plainButton} disabled={busy !== null} onClick={() => attempt("remove", async () => onBoard((await radarApi.removeStyle()).board, "Voice sample removed."))}>
              {busy === "remove" && <Spinner />}
              Remove
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={show} className="mt-2 flex flex-col gap-3" aria-label="Teach your voice">
          <TextAreaField
            label="A short sample of how you write"
            hint={`A few sentences you’d send a customer, with your greeting and sign-off (${STYLE_MIN_CHARS} to ${STYLE_MAX_CHARS} characters). AI sees it when drafting, with contact details hidden.`}
            value={sample}
            rows={5}
            minLength={STYLE_MIN_CHARS}
            maxLength={STYLE_MAX_CHARS}
            required
            placeholder={"Hey there!\nThanks so much for stopping in. We’d love to help.\nCheers,\nSam"}
            onChange={(e) => {
              setSample(e.target.value);
              setPreview(null);
            }}
          />
          {preview && (
            <div role="status" className="rounded-2xl border border-line-strong bg-surface-2 p-3">
              <p className="mb-1 text-[14px] font-semibold">What drafts will pick up</p>
              <Traits traits={preview.traits} />
            </div>
          )}
          <div className={buttonRow}>
            {preview ? (
              <button type="button" className={mainButton} onClick={approve} disabled={busy !== null}>
                {busy === "approve" && <Spinner />}
                Approve this voice
              </button>
            ) : (
              <button type="submit" className={mainButton} disabled={busy !== null}>
                {busy === "preview" && <Spinner />}
                Show what it picks up
              </button>
            )}
            {style && (
              <button type="button" className={plainButton} onClick={() => { setEditing(false); setPreview(null); }}>
                Cancel
              </button>
            )}
          </div>
        </form>
      )}
      {error && (
        <div className="mt-3">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
    </Card>
  );
}
