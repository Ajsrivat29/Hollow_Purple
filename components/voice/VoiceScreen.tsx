"use client";

import { ArrowLeft, Mic } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { describeError, signedOut } from "@/components/account/api";
import { smallButton } from "@/components/analytics/parts";
import { primaryButton } from "@/components/builder/fields";
import { SiteApiError } from "@/components/builder/api";
import { Card, Notice } from "@/components/builder/fields";
import { usePaged } from "@/components/dashboard/parts";
import { useStore } from "@/components/dashboard/store";
import { cn } from "@/components/ui";
import { tabHref, VOICE_NOTE_EVENT } from "@/lib/dashboard/tabs";
import type { SubmitOutcome, VoiceEntry, VoiceInbox } from "@/lib/voice/types";
import { voiceApi } from "./api";
import { Capture } from "./Capture";
import { EntryCard } from "./EntryCard";

/**
 * Voice Inbox for the signed-in owner's business.
 *
 * Next.js keeps a page's state while you're elsewhere in the app, which here
 * would bring back one owner's notes after another signs in, so everything is
 * thrown away whenever the page is left.
 */
export function VoiceScreen({ onTalk }: { /** Starts Amicable listening. Left out where it can't. */ onTalk?: (() => void) | undefined }) {
  const [visit, setVisit] = useState(0);
  useLayoutEffect(() => () => setVisit((v) => v + 1), []);
  return <Screen key={visit} onTalk={onTalk} />;
}

function Screen({ onTalk }: { onTalk?: (() => void) | undefined }) {
  const { onSignedOut, recheck } = useStore();
  const [inbox, setInbox] = useState<VoiceInbox | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** The note to move the keyboard and screen reader to once it is on the page. */
  const arrived = useRef<string | null>(null);
  const [arrivals, setArrivals] = useState(0);
  const title = useRef<HTMLHeadingElement>(null);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  /** Signed out, or no longer an owner with a business open: the dashboard takes over. */
  const refused = useCallback(
    (err: unknown) => {
      if (signedOut(err)) onSignedOut();
      else if (err instanceof SiteApiError && (err.status === 404 || err.code === "CHOOSE_BUSINESS")) recheck();
    },
    [onSignedOut, recheck],
  );

  useEffect(() => {
    const controller = new AbortController();
    voiceApi.inbox(controller.signal).then(
      ({ inbox: next }) => {
        setInbox(next);
        setFailure(null);
        setOpen((o) => (next.entries.some((e) => e.id === o) ? o : (next.entries[0]?.id ?? null)));
      },
      (err: Error) => {
        if (err.name === "AbortError") return;
        refused(err);
        setFailure(describeError(err));
      },
    );
    return () => controller.abort();
  }, [version, refused]);

  // Amicable saved a note while this page was open.
  useEffect(() => {
    window.addEventListener(VOICE_NOTE_EVENT, reload);
    return () => window.removeEventListener(VOICE_NOTE_EVENT, reload);
  }, [reload]);

  useEffect(() => {
    if (!arrived.current) return;
    const heading = document.querySelector<HTMLElement>(`[data-entry="${arrived.current}"] h2`);
    if (!heading) return;
    arrived.current = null;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [arrivals, inbox]);

  const put = useCallback((entry: VoiceEntry) => {
    setInbox((old) => {
      if (!old) return old;
      const known = old.entries.some((e) => e.id === entry.id);
      return { ...old, entries: known ? old.entries.map((e) => (e.id === entry.id ? entry : e)) : [entry, ...old.entries] };
    });
  }, []);

  const onOutcome = useCallback(
    (outcome: SubmitOutcome) => {
      if (outcome.outcome !== "entry") return;
      // The server decides which business a note is for. If that isn't the one on screen, show the right one.
      if (inbox && outcome.business !== inbox.business) {
        setNotice(`Saved under ${outcome.business}, the business now chosen on your account.`);
        setInbox(null);
        reload();
        recheck();
      } else put(outcome.entry);
      setOpen(outcome.entry.id);
      arrived.current = outcome.entry.id;
      setArrivals((n) => n + 1);
    },
    [inbox, put, reload, recheck],
  );

  const onStale = useCallback(() => {
    setNotice("That changed somewhere else, so here is the latest.");
    reload();
  }, [reload]);

  async function submit(text: string) {
    setNotice(null);
    try {
      const outcome = await voiceApi.submit(text, "typed");
      if (outcome.outcome === "retry") return { retry: outcome.message };
      onOutcome(outcome);
      return {};
    } catch (err) {
      refused(err);
      return { error: describeError(err) };
    }
  }

  const notes = usePaged(inbox?.entries ?? [], 5);

  return (
    <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)]">
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-col gap-1">
          <Link href={tabHref("ai-tools")} className="inline-flex min-h-8 items-center gap-1 self-start rounded-md text-[13px] font-medium text-muted hover:text-fg">
            <ArrowLeft className="size-4" aria-hidden="true" />
            AI Tools
          </Link>
          <h1 ref={title} tabIndex={-1} className="text-[19px] font-semibold tracking-tight outline-offset-4">
            Voice Inbox
          </h1>
          <p className="text-[14px] text-muted">
            Say or type what happened. You get a to-do list, supply notes, reply drafts and a post for tomorrow. Approved to-dos and restocks go to Tasks. Nothing is sent or posted: you copy replies and posts yourself.
          </p>
        </div>

        {notice && <Notice tone="info">{notice}</Notice>}
        {/* Keys, so what loads takes the grey shapes' place instead of pushing them along. */}
        {!inbox && !failure && <div key="capture-loading" aria-hidden="true" className="h-[410px] animate-pulse rounded-[22px] border border-line bg-surface-2" />}
        {inbox && (
          <Card key="capture">
            {onTalk && (
              <div className="mb-4 flex flex-wrap items-center gap-3 border-b border-line pb-4">
                <button type="button" className={primaryButton} onClick={onTalk}>
                  <Mic className="size-4" aria-hidden="true" />
                  Talk to Amicable
                </button>
                <p className="min-w-0 flex-1 text-[13px] text-muted">Say “take a note”, then what happened.</p>
              </div>
            )}
            <Capture label="Your note" submitLabel="Sort this out" busyLabel="Working…" onSubmit={submit} />
            <p className="mt-3 text-[12px] leading-snug text-muted">
              When you speak, your browser turns it into text, and some browsers send the audio to their maker to do that (Chrome sends it to Google). Essex Local keeps only the text, which you can delete.
            </p>
          </Card>
        )}
      </div>

      {failure && !inbox ? (
        <Card>
          <Notice tone="error" title="Voice Inbox didn’t load">
            {failure}
          </Notice>
          <button
            type="button"
            className={cn(smallButton, "mt-3 h-11")}
            onClick={() => {
              setFailure(null);
              reload();
            }}
          >
            Try again
          </button>
        </Card>
      ) : !inbox ? (
        <div key="loading" data-testid="loading">
          <p role="status" className="sr-only">
            Loading your notes…
          </p>
          <div aria-hidden="true" className="h-72 animate-pulse rounded-[22px] border border-line bg-surface-2" />
        </div>
      ) : inbox.entries.length === 0 ? (
        <div key="empty" className="rounded-[22px] border border-dashed border-line-strong p-5 text-[14px] lg:mt-1">
          <p className="font-semibold">No notes yet</p>
          <p className="mt-1 text-muted">Try: “We sold out of sourdough today, and someone asked about catering.”</p>
        </div>
      ) : (
        <div key="notes" className="flex min-w-0 flex-col gap-3">
          {notes.shown.map((entry) => (
            <EntryCard
              key={entry.id}
              entry={entry}
              open={open === entry.id}
              onToggle={() => setOpen((o) => (o === entry.id ? null : entry.id))}
              onEntry={put}
              onOutcome={onOutcome}
              onStale={onStale}
              onSignedOut={onSignedOut}
              onDeleted={(id) => {
                setInbox((old) => (old ? { ...old, entries: old.entries.filter((e) => e.id !== id) } : old));
                setNotice("Note deleted.");
                // The button that was pressed is gone with the note.
                title.current?.focus({ preventScroll: true });
              }}
            />
          ))}
          {notes.button}
        </div>
      )}
    </div>
  );
}
