"use client";

import { ClipboardPaste, PenLine, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useCallback, useState } from "react";

import { describeError, signedOut } from "@/components/account/api";
import { AiTag } from "@/components/analytics/parts";
import { SiteApiError } from "@/components/builder/api";
import { Card, Notice } from "@/components/builder/fields";
import { usePaged } from "@/components/dashboard/parts";
import { useStore, type useRadar } from "@/components/dashboard/store";
import { Spinner } from "@/components/ui";
import { MESSAGE_SOURCES_PATH } from "@/lib/dashboard/tabs";
import type { RadarBoard } from "@/lib/radar/types";
import { radarApi } from "./api";
import { ago } from "./format";
import { DoneRow, MessageCard } from "./MessageCard";
import { PasteForm } from "./PasteForm";
import { buttonRow, mainButton, plainButton } from "./styles";
import { OwnerVoice } from "./VoiceCard";

/** Spam is on the list, but nobody is waiting on an answer to it. */
function tally(open: RadarBoard["open"]) {
  const spam = open.filter((m) => m.triage.kind === "spam").length;
  return { answer: open.length - spam, spam };
}

function sorted(board: RadarBoard) {
  const { answer, spam } = tally(board.open);
  const first = answer ? `Sorted. ${answer} to answer, most pressing first.` : "Nothing waiting for a reply.";
  return spam ? `${first} ${spam} ${spam === 1 ? "looks" : "look"} like spam.` : first;
}

const summaryStyle = "min-h-11 cursor-pointer rounded-md py-2 text-[15px] font-semibold";

/** Reply Radar: the signed-in owner's customer messages, most pressing first. */
export function RadarPanel({ radar }: { radar: ReturnType<typeof useRadar> }) {
  const { onSignedOut, recheck } = useStore();
  const [pending, setPending] = useState<"check" | "example" | null>(null);
  const [pasting, setPasting] = useState(false);
  const [said, setSaid] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  const board = radar.data?.board;
  const now = radar.data?.at ?? 0;
  const checking = pending === "check";
  const { setBoard, retry } = radar;
  const onBoard = useCallback(
    (next: RadarBoard, message?: string) => {
      setBoard(next);
      setProblem(null);
      if (message !== undefined) setSaid(message);
    },
    [setBoard],
  );
  const onStale = useCallback(
    (message: string) => {
      setProblem(message);
      retry();
    },
    [retry],
  );

  const open = usePaged(board?.open ?? [], 3);
  const snoozed = usePaged(board?.snoozed ?? [], 3);
  const done = usePaged(board?.done ?? [], 5);

  function refused(err: unknown) {
    if (signedOut(err)) return onSignedOut();
    if (err instanceof SiteApiError && (err.status === 404 || err.code === "CHOOSE_BUSINESS")) recheck();
    setProblem(describeError(err));
  }

  async function check() {
    setPending("check");
    setProblem(null);
    setSaid("Sorting your messages and drafting replies. This can take up to a minute.");
    try {
      const { board: next } = await radarApi.check();
      onBoard(next, sorted(next));
    } catch (err) {
      setSaid("");
      refused(err);
    } finally {
      setPending(null);
    }
  }

  async function loadExample() {
    setPending("example");
    setProblem(null);
    try {
      onBoard((await radarApi.demo()).board, "Example messages loaded. Tap “Check now”.");
    } catch (err) {
      refused(err);
    } finally {
      setPending(null);
    }
  }

  if (!board) {
    return (
      <Card>
        <Notice tone="error" title="Reply Radar didn’t load">
          {radar.error}
        </Notice>
        <button type="button" className={`${plainButton} mt-3`} onClick={retry}>
          Try again
        </button>
      </Card>
    );
  }

  const shared = { replyTo: board.replyTo, now, onBoard, onSignedOut, onStale };
  let rank = 0;

  return (
    <section aria-labelledby="reply-radar" className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="reply-radar" className="text-[19px] font-semibold tracking-tight">
          Reply Radar
        </h2>
        <div className={buttonRow}>
          <button type="button" className={mainButton} onClick={check} disabled={pending !== null}>
            {checking ? <Spinner /> : <RefreshCw className="size-4" aria-hidden="true" />}
            {checking ? "Checking…" : board.unchecked ? `Check now · ${board.unchecked} new` : "Check now"}
          </button>
          <button type="button" className={plainButton} onClick={() => setPasting((p) => !p)} aria-expanded={pasting}>
            <ClipboardPaste className="size-4" aria-hidden="true" />
            Paste a message
          </button>
        </div>
      </div>
      <p className="text-[13px] text-muted">
        Customer messages, most pressing first, each with a reply drafted. Nothing is sent until you tap Send.{" "}
        <Link href={MESSAGE_SOURCES_PATH} className="font-semibold text-accent underline underline-offset-2">
          Where messages come from
        </Link>
      </p>
      {board.lastCheck && (
        <div className="flex flex-col gap-1 px-1 text-[12px] leading-snug text-muted" data-testid="last-check">
          <p>
            <span className="mr-1.5">
              <AiTag ai={board.lastCheck.label.startsWith("AI")} label={`Checked ${ago(board.lastCheck.at, now)}`} />
            </span>
            {board.lastCheck.label}
          </p>
          {board.lastCheck.notes.map((note) => (
            <p key={note}>{note}</p>
          ))}
        </div>
      )}

      {problem && <Notice tone="error">{problem}</Notice>}
      <p role="status" className={said ? "px-1 text-[14px] font-medium" : "sr-only"}>
        {said}
      </p>

      {pasting && <PasteForm onBoard={onBoard} onSignedOut={onSignedOut} onClose={() => setPasting(false)} />}

      <section aria-labelledby="to-answer" className="flex flex-col gap-3">
        <h2 id="to-answer" className="text-[15px] font-semibold">
          To answer {board.open.length > 0 && <span className="text-muted">({tally(board.open).answer})</span>}
        </h2>
        {board.open.length === 0 ? (
          <div className="flex flex-col items-start gap-3 rounded-[22px] border border-dashed border-line-strong p-4">
            <p className="text-[14px] text-muted">Nothing waiting. Paste a message, or turn on the form on your website in Settings.</p>
            {board.demo && (
              <button type="button" className={plainButton} onClick={loadExample} disabled={pending !== null}>
                {pending === "example" ? "Loading examples…" : "Load the three example messages"}
              </button>
            )}
          </div>
        ) : (
          <>
            <ol className="flex flex-col gap-3">
              {open.shown.map((message, index) => (
                <li key={message.id}>
                  <MessageCard message={message} rank={message.triage.kind === "spam" ? null : ++rank} folded={index > 0} {...shared} />
                </li>
              ))}
            </ol>
            {open.button}
          </>
        )}
      </section>

      <div className="flex flex-col">
        {board.snoozed.length > 0 && (
          <details>
            <summary className={summaryStyle}>Snoozed ({board.snoozed.length})</summary>
            <div className="flex flex-col gap-3">
              <ol className="flex flex-col gap-3">
                {snoozed.shown.map((message) => (
                  <li key={message.id}>
                    <MessageCard message={message} rank={null} {...shared} />
                  </li>
                ))}
              </ol>
              {snoozed.button}
            </div>
          </details>
        )}

        {board.done.length > 0 && (
          <details>
            <summary className={summaryStyle}>Answered and dismissed ({board.done.length})</summary>
            <div className="flex flex-col gap-3">
              <Card>
                <ul>
                  {done.shown.map((message) => (
                    <DoneRow key={message.id} message={message} {...shared} />
                  ))}
                </ul>
              </Card>
              {done.button}
            </div>
          </details>
        )}

        <details>
          <summary className={summaryStyle}>
            <PenLine className="mr-1.5 inline size-4 align-[-2px] text-accent" aria-hidden="true" />
            Your reply voice{board.style ? " (set)" : ""}
          </summary>
          <OwnerVoice style={board.style} onBoard={onBoard} onSignedOut={onSignedOut} />
        </details>
      </div>
    </section>
  );
}
