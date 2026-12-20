"use client";

import { Inbox, Mail, Trash2 } from "lucide-react";
import { useState } from "react";

import { describeError, signedOut } from "@/components/account/api";
import { Card, Notice } from "@/components/builder/fields";
import { Spinner } from "@/components/ui";
import type { RadarBoard } from "@/lib/radar/types";
import { radarApi } from "./api";
import { ago } from "./format";
import { buttonRow, mainButton, plainButton } from "./styles";

type Props = { board: RadarBoard; now: number; onBoard: (board: RadarBoard, said?: string) => void; onSignedOut: () => void };

/** Where messages come from, and the way to delete all of it. */
export function Sources({ board, now, onBoard, onSignedOut }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aiAllowed, setAiAllowed] = useState(false);
  const [wiping, setWiping] = useState(false);
  const { form, gmail } = board;

  async function attempt(name: string, work: () => Promise<void>) {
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

  return (
    <Card>
      <h2 className="flex items-center gap-2 text-[17px] font-semibold tracking-tight">
        <Inbox className="size-4 text-accent" aria-hidden="true" />
        Where messages come from
      </h2>

      <div className="mt-3 flex flex-col gap-2">
        <h3 className="text-[14px] font-semibold">Message form on your website {form.enabled && <span className="text-accent">· On</span>}</h3>
        <p className="text-[13px] leading-snug text-muted">
          {form.blocked ?? (form.enabled ? "Visitors can write to you from your page. Their messages land here." : "Add a form to your published website, so visitors can write to you.")}
        </p>
        {!form.blocked && (
          <div className={buttonRow}>
            <button
              type="button"
              className={form.enabled ? plainButton : mainButton}
              disabled={busy !== null}
              onClick={() => attempt("form", async () => onBoard((await radarApi.contactForm(!form.enabled)).board, form.enabled ? "The form is off." : "The form is on. It can take up to a minute to appear."))}
            >
              {busy === "form" && <Spinner />}
              {form.enabled ? "Turn the form off" : "Turn the form on"}
            </button>
            {form.siteUrl && (
              <a className={plainButton} href={form.siteUrl} target="_blank" rel="noopener">
                View your page
              </a>
            )}
          </div>
        )}
      </div>

      <div className="mt-4 flex flex-col gap-2 border-t border-line pt-3">
        <h3 className="flex items-center gap-1.5 text-[14px] font-semibold">
          <Mail className="size-4" aria-hidden="true" />
          Gmail, read-only {gmail.connected && <span className="text-accent">· Connected</span>}
        </h3>
        {gmail.connected ? (
          <>
            <p className="text-[13px] leading-snug break-words text-muted">
              Reading {gmail.connected.address}
              {gmail.connected.lastSyncAt ? `, last ${ago(gmail.connected.lastSyncAt, now)}` : ""}. Reply Radar can’t send, change or delete your mail.{" "}
              {gmail.connected.aiAllowed ? "AI may sort and draft replies to it." : "AI is not used on it: plain rules sort it."}
            </p>
            <div className={buttonRow}>
              <button type="button" className={plainButton} disabled={busy !== null} onClick={() => attempt("gmail", async () => onBoard((await radarApi.disconnectGmail()).board, "Gmail disconnected, and its messages deleted."))}>
                {busy === "gmail" && <Spinner />}
                Disconnect and delete its messages
              </button>
            </div>
          </>
        ) : gmail.available ? (
          <>
            <p className="text-[13px] leading-snug text-muted">
              Brings recent inbox messages in. Google will ask you to allow reading only: nothing can be sent, changed or deleted. You can disconnect at any time.
            </p>
            <label className="flex gap-2.5 text-[13px] leading-snug">
              <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" checked={aiAllowed} onChange={(e) => setAiAllowed(e.target.checked)} />
              <span>
                Also let AI sort and draft replies to my Gmail messages. Their text, with email addresses and phone numbers hidden, goes to AI providers whose free tiers may keep it. Leave unticked to use plain rules only.
              </span>
            </label>
            <div className={buttonRow}>
              <button
                type="button"
                className={mainButton}
                disabled={busy !== null}
                onClick={() =>
                  attempt("gmail", async () => {
                    const { url } = await radarApi.connectGmail(aiAllowed);
                    window.location.assign(url);
                  })
                }
              >
                {busy === "gmail" && <Spinner />}
                Connect Gmail
              </button>
            </div>
          </>
        ) : (
          <p className="text-[13px] leading-snug text-muted">Reading Gmail isn’t switched on for this site yet. Paste messages instead, or use the website form.</p>
        )}
      </div>

      <div className="mt-4 flex flex-col gap-2 border-t border-line pt-3">
        {board.demo && (
          <div className={buttonRow}>
            <button type="button" className={plainButton} disabled={busy !== null} onClick={() => attempt("demo", async () => onBoard((await radarApi.demo()).board, "Example messages loaded."))}>
              {busy === "demo" && <Spinner />}
              Reload the example messages
            </button>
          </div>
        )}
        {wiping ? (
          <div role="group" aria-label="Confirm deleting everything" className="flex flex-col gap-2">
            <p className="text-[14px] font-medium">Delete every message, reply and your voice sample, switch the form off and disconnect Gmail? This can’t be undone.</p>
            <div className={buttonRow}>
              <button
                type="button"
                className={plainButton}
                disabled={busy !== null}
                onClick={() =>
                  attempt("wipe", async () => {
                    onBoard((await radarApi.wipe()).board, "Everything Reply Radar held has been deleted.");
                    setWiping(false);
                  })
                }
              >
                {busy === "wipe" && <Spinner />}
                <span className="text-danger">Delete everything</span>
              </button>
              <button type="button" className={plainButton} onClick={() => setWiping(false)} autoFocus>
                Keep it
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-md text-[13px] font-medium text-danger" onClick={() => setWiping(true)}>
            <Trash2 className="size-4" aria-hidden="true" />
            Delete all Reply Radar data
          </button>
        )}
      </div>

      {error && (
        <div className="mt-3">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
    </Card>
  );
}
