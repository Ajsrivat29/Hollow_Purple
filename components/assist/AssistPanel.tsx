"use client";

import { Check, Copy, RotateCcw, Sparkles } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { describeError, signedOut } from "@/components/account/api";
import { Numbers, smallButton } from "@/components/analytics/parts";
import { inputClass, Notice, primaryButton, secondaryButton, textareaClass } from "@/components/builder/fields";
import { Box, LoadError } from "@/components/dashboard/parts";
import { useAssist, useStore } from "@/components/dashboard/store";
import { cn, Spinner } from "@/components/ui";
import { ASSIST_NAMES, ASSIST_REQUEST_MAX, type AssistFeature, type AssistMeta, type AssistView, type BriefView, type CitedLine, type ProofView, type QuietView, type SwapView } from "@/lib/assist/types";
import { assistApi } from "./api";

const INTRO: Record<AssistFeature, string> = {
  brief: "Your week in a few lines, written from your own numbers. Every figure links to where it came from.",
  quiet: "Finds your slowest two hours from your visit data and drafts an offer for them. Nothing goes on your listing until you approve it.",
  swap: "Suggests nearby Essex County businesses to team up with, and drafts a note to each. Nothing is sent: copy a note if you like it.",
  proof: "Shows whether a promotion brought people in, counted from your own records, with where each number came from.",
};

const RUN: Record<AssistFeature, [first: string, again: string]> = {
  brief: ["Write my Monday Brief", "Write it again"],
  quiet: ["Draft an offer for my quiet hours", "Draft another offer"],
  swap: ["Find neighbors to team up with", "Find others"],
  proof: ["Check if it worked", "Check again"],
};

const ASK: Record<AssistFeature, string> = {
  brief: "Anything to focus on this week? (optional)",
  quiet: "Any kind of offer you have in mind? (optional)",
  swap: "What kind of neighbor would you like? (optional)",
  proof: "Anything you want to know about it? (optional)",
};

function Lines({ lines }: { lines: CitedLine[] }) {
  return (
    <ul className="mt-1 flex flex-col gap-2">
      {lines.map((line, i) => (
        <li key={i} className="text-[15px]">
          {line.text}
          <Numbers facts={line.facts} label="Where these numbers come from" />
        </li>
      ))}
    </ul>
  );
}

function Made({ meta }: { meta: AssistMeta }) {
  return (
    <div className="mt-3 border-t border-line pt-3 text-[13px] text-muted">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold tracking-wide text-fg uppercase">
          {meta.mode === "ai" && <Sparkles className="size-3 text-accent" aria-hidden="true" />}
          {meta.mode === "ai" ? "AI generated" : "Fixed rules"}
        </span>
        <span>{meta.label}</span>
      </p>
      {meta.request && <p className="mt-1">You asked: “{meta.request}”</p>}
      {meta.notes.map((note) => (
        <p key={note} className="mt-1">
          {note}
        </p>
      ))}
      <p className="mt-1">
        Written {new Date(meta.generatedAt).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" })}
        {meta.runId && <span> · audit run {meta.runId}</span>}
      </p>
    </div>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={smallButton}
      onClick={() =>
        void navigator.clipboard.writeText(text).then(
          () => setCopied(true),
          () => setCopied(false),
        )
      }
      aria-label={label}
    >
      {copied ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

function Brief({ view }: { view: BriefView }) {
  return (
    <div className="mt-3">
      <p className="text-[16px] font-medium">{view.opener.text}</p>
      <Numbers facts={view.opener.facts} label="Where these numbers come from" />
      <div className="mt-3 grid gap-3 md:grid-cols-3">
        {view.sections.map((s) => (
          <section key={s.kind} aria-label={s.title} className="rounded-2xl bg-surface-2 p-3">
            <h4 className="text-[14px] font-semibold">{s.title}</h4>
            {s.lines.length ? <Lines lines={s.lines} /> : <p className="mt-1 text-[14px] text-muted">Nothing to say here this week.</p>}
          </section>
        ))}
      </div>
    </div>
  );
}

function Quiet({ view, onChange }: { view: QuietView; onChange: (v: QuietView) => void }) {
  const { onSignedOut } = useStore();
  const [title, setTitle] = useState(view.offer.title);
  const [description, setDescription] = useState(view.offer.description);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const titleId = useId();
  const descId = useId();

  async function act(fn: () => Promise<{ result: QuietView }>, done: string) {
    setBusy(true);
    setError(null);
    try {
      const { result } = await fn();
      onChange(result);
      setSaid(done);
    } catch (err) {
      if (signedOut(err)) return onSignedOut();
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  const approved = view.status === "approved";
  return (
    <div className="mt-3 flex flex-col gap-3">
      <div className="rounded-2xl bg-surface-2 p-3 text-[14px]">
        <p>
          Your quietest time: <strong>{view.window.label}</strong>, about {view.window.average} visits on average.
          {view.window.busiestLabel && (
            <span>
              {" "}
              Busiest: {view.window.busiestLabel}, about {view.window.busiestAverage}.
            </span>
          )}
        </p>
        <p className="mt-1 text-[13px] text-muted">From {view.window.source}.</p>
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor={titleId} className="text-[14px] font-semibold">
          Offer title
        </label>
        <input id={titleId} className={inputClass} value={title} maxLength={60} disabled={approved || busy} onChange={(e) => setTitle(e.target.value)} />
        <label htmlFor={descId} className="text-[14px] font-semibold">
          What customers get
        </label>
        <textarea id={descId} className={textareaClass} value={description} maxLength={240} disabled={approved || busy} onChange={(e) => setDescription(e.target.value)} />
        <p className="text-[13px] text-muted">Runs until {new Date(`${view.offer.endsOn}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" })}. Change anything before you approve it.</p>
      </div>
      <div>
        <h4 className="text-[14px] font-semibold">A post to announce it</h4>
        <p className="mt-1 text-[15px]">{view.post.text}</p>
        <div className="mt-2">
          <CopyButton text={view.post.text} label="Copy the post" />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {approved ? (
          <>
            <Notice tone="ok">It’s on your listing. Customers see it on the map.</Notice>
            <button type="button" className={secondaryButton} disabled={busy} onClick={() => void act(() => assistApi.undo(), "Taken off your listing.")}>
              {busy ? <Spinner /> : <RotateCcw className="size-4" aria-hidden="true" />}
              Undo: take it off my listing
            </button>
          </>
        ) : (
          <button type="button" className={primaryButton} disabled={busy || !title.trim() || !description.trim()} onClick={() => void act(() => assistApi.approve(title, description), "Approved. It’s on your listing now.")}>
            {busy ? <Spinner /> : <Check className="size-4" aria-hidden="true" />}
            Approve and add to my listing
          </button>
        )}
      </div>
      <p role="status" className="sr-only">
        {said}
      </p>
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}

function Swap({ view }: { view: SwapView }) {
  return (
    <div className="mt-3 flex flex-col gap-3">
      <p className="text-[13px] text-muted">Chosen from the {view.considered} nearest businesses on the map that aren’t in your line of work. Only their public listing was used.</p>
      <ul className="flex flex-col gap-3">
        {view.picks.map((p) => (
          <li key={p.id} className="rounded-2xl bg-surface-2 p-3">
            <h4 className="text-[15px] font-semibold">{p.name}</h4>
            <p className="text-[13px] text-muted">
              {[p.kind, p.town, `${p.distanceKm} km away`].filter(Boolean).join(" · ")}
            </p>
            <p className="mt-1 text-[14px]">{p.reason}</p>
            <p className="mt-2 rounded-xl border border-line bg-surface p-3 text-[14px] whitespace-pre-line">{p.pitch}</p>
            <div className="mt-2">
              <CopyButton text={p.pitch} label={`Copy the note to ${p.name}`} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Proof({ view }: { view: ProofView }) {
  const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return (
    <div className="mt-3 flex flex-col gap-3">
      <p className="text-[13px] text-muted">
        “{view.promotion.title}”, {day(view.window.from)} – {day(view.window.to)}, against {day(view.window.beforeFrom)} – {day(view.window.beforeTo)}.
      </p>
      <Lines lines={view.story} />
      <div>
        <h4 className="text-[14px] font-semibold">What next</h4>
        <Lines lines={view.next} />
      </div>
      <details className="text-[13px]">
        <summary className="cursor-pointer font-semibold text-accent">Every figure and the records it was counted from</summary>
        <table className="mt-2 w-full text-left">
          <caption className="sr-only">Figures for {view.promotion.title}</caption>
          <thead>
            <tr className="text-muted">
              <th scope="col" className="py-1 pr-2 font-medium">Figure</th>
              <th scope="col" className="py-1 pr-2 font-medium">Value</th>
              <th scope="col" className="py-1 font-medium">Counted from</th>
            </tr>
          </thead>
          <tbody>
            {view.figures.map((f) => (
              <tr key={f.id} className="border-t border-line align-top">
                <td className="py-1 pr-2">{f.label}</td>
                <td className="py-1 pr-2 font-medium">{f.value}</td>
                <td className="py-1 text-muted">{f.source}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

/** One owner assistant: what it does, a button to run it, and what it wrote. Loading, empty, error and retry each have their own state. */
export function AssistPanel<F extends AssistFeature>({ feature, className, aside }: { feature: F; className?: string; aside?: ReactNode }) {
  const { business, onSignedOut, changed } = useStore();
  const [promotionId, setPromotionId] = useState<string | undefined>(undefined);
  const state = useAssist(feature, promotionId);
  const [request, setRequest] = useState("");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const resultRef = useRef<HTMLDivElement>(null);
  // After a run, focus moves to what was written, so keyboard and screen reader users land on it.
  const focusNext = useRef(false);
  const askId = useId();
  const pickId = useId();
  const shown = state.data?.result ?? null;

  useEffect(() => {
    if (!focusNext.current || !shown) return;
    focusNext.current = false;
    resultRef.current?.focus();
  }, [shown]);

  const title = ASSIST_NAMES[feature];
  if (!state.data) {
    if (state.error) return <LoadError title={`${title} didn’t load`} message={state.error} onRetry={state.retry} />;
    return (
      <Box title={title} className={className}>
        <p role="status" className="sr-only">
          Loading {title}…
        </p>
        <div aria-hidden="true" className="mt-3 h-28 animate-pulse rounded-2xl bg-surface-2" />
      </Box>
    );
  }

  const data = state.data;
  const result = data.result as AssistView[F] | null;

  async function run() {
    setRunning(true);
    setError(null);
    setSaid(`Working on your ${title}. This can take up to a minute.`);
    try {
      const { result: written } = await assistApi.run(feature, { ...(request.trim() ? { request: request.trim() } : {}), ...(promotionId ? { promotionId } : {}) });
      state.set({ ...data, result: written });
      setSaid(`${title} is ready.`);
      focusNext.current = true;
    } catch (err) {
      if (signedOut(err)) return onSignedOut();
      setError(describeError(err));
      setSaid("");
    } finally {
      setRunning(false);
    }
  }

  return (
    <Box title={title} className={className} aside={aside}>
      <article aria-label={`${title} for ${business.name}`}>
        <p className="mt-1 text-[14px] text-muted">{INTRO[feature]}</p>

        {data.promotions && data.promotions.length > 0 && (
          <div className="mt-3 flex flex-col gap-1">
            <label htmlFor={pickId} className="text-[14px] font-semibold">
              Promotion
            </label>
            <select id={pickId} className={inputClass} value={promotionId ?? data.promotions[0].id} onChange={(e) => setPromotionId(e.target.value)} disabled={running}>
              {data.promotions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                  {p.hasEvents ? "" : " (nothing recorded yet)"}
                </option>
              ))}
            </select>
          </div>
        )}

        {!data.ready ? (
          <div className="mt-3 rounded-2xl border border-dashed border-line-strong px-4 py-6 text-center text-[14px]" data-testid="assist-empty">
            <p className="font-semibold">Not yet</p>
            <p className="mt-1 text-muted">{data.why}</p>
          </div>
        ) : (
          <div className="mt-3 flex flex-col gap-2">
            {!data.aiConfigured && <Notice tone="info">AI isn’t set up on this server, so this is written by fixed rules from your numbers.</Notice>}
            <label htmlFor={askId} className="text-[14px] font-semibold">
              {ASK[feature]}
            </label>
            <textarea id={askId} className={cn(textareaClass, "min-h-16")} value={request} maxLength={ASSIST_REQUEST_MAX} onChange={(e) => setRequest(e.target.value)} disabled={running} />
            <div>
              <button type="button" className={primaryButton} onClick={() => void run()} disabled={running} aria-busy={running}>
                {running ? <Spinner /> : <Sparkles className="size-4" aria-hidden="true" />}
                {running ? "Working… up to a minute" : RUN[feature][result ? 1 : 0]}
              </button>
            </div>
          </div>
        )}

        <p role="status" className="sr-only">
          {said}
        </p>
        {error && (
          <div className="mt-3" data-testid="assist-error">
            <Notice tone="error" title="That didn’t work">
              {error}
            </Notice>
            <button type="button" className={cn(smallButton, "mt-2")} onClick={() => void run()} disabled={running}>
              Try again
            </button>
          </div>
        )}

        {result && (
          <div ref={resultRef} tabIndex={-1} className="outline-none" data-testid="assist-result">
            {feature === "brief" && <Brief view={result as BriefView} />}
            {feature === "quiet" && (
              <Quiet
                key={(result as QuietView).generatedAt}
                view={result as QuietView}
                onChange={(v) => {
                  state.set({ ...data, result: v as AssistView[F] });
                  changed();
                }}
              />
            )}
            {feature === "swap" && <Swap view={result as SwapView} />}
            {feature === "proof" && <Proof view={result as ProofView} />}
            <Made meta={result} />
          </div>
        )}
      </article>
    </Box>
  );
}
