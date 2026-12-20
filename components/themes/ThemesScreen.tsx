"use client";

import { ArrowLeft, ChevronDown, Sparkles, Wrench } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef } from "react";

import { smallButton } from "@/components/analytics/parts";
import { Notice } from "@/components/builder/fields";
import { Box, LoadError, TabSkeleton, usePaged } from "@/components/dashboard/parts";
import { cn, Spinner } from "@/components/ui";
import { DATA_PATH, tabHref } from "@/lib/dashboard/tabs";
import { MIN_REVIEWS, type ThemeReview, type ThemesView, type ThemeView } from "@/lib/themes/types";
import { basedOn, NOT_ENOUGH, useThemes } from "./useThemes";

type Kind = "praise" | "complaint";

const day = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

function ReviewItem({ review }: { review: ThemeReview }) {
  const at = review.text.indexOf(review.quote);
  return (
    <li className="rounded-xl bg-surface-2 p-3" data-testid="theme-review">
      <p className="flex flex-wrap gap-x-3 text-[12px] text-muted">
        <span>{day(review.date)}</span>
        <span>{review.rating} of 5 stars</span>
        <span>{review.source}</span>
      </p>
      <p className="mt-1 text-[14px] break-words">
        {at < 0 ? (
          review.text
        ) : (
          <>
            {review.text.slice(0, at)}
            <mark className="rounded bg-accent-soft px-0.5 font-medium text-fg">{review.quote}</mark>
            {review.text.slice(at + review.quote.length)}
          </>
        )}
      </p>
      {review.disputed && <p className="mt-1 text-[12px] text-muted">A second reader didn’t give this review the same tag.</p>}
    </li>
  );
}

function ThemeItem({ theme, kind }: { theme: ThemeView; kind: Kind }) {
  const id = `${kind}-${theme.theme}`;
  const ref = useRef<HTMLDetailsElement>(null);
  const { shown, button } = usePaged(theme.reviews, 5);

  // Arriving by a link to this theme opens it.
  useEffect(() => {
    const el = ref.current;
    if (!el || window.location.hash !== `#${id}`) return;
    el.open = true;
    el.scrollIntoView({ block: "nearest" });
  }, [id]);

  return (
    <li>
      <details ref={ref} id={id} className="group scroll-mt-24 rounded-2xl border border-line" data-testid="theme">
        <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 rounded-2xl px-3 py-2 focus-visible:outline-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline justify-between gap-2">
              <span className="font-semibold">{theme.label}</span>
              <span className="text-[13px] text-muted">{theme.percent}%</span>
            </span>
            <span className="block text-[13px] text-muted" data-testid="theme-statement">
              {theme.statement}
              <span className="sr-only"> as {kind === "praise" ? "praise" : "a complaint"}</span>
            </span>
            <span aria-hidden="true" className="mt-1 block h-1.5 overflow-hidden rounded-full bg-surface-2">
              <span className="block h-full rounded-full" style={{ width: `${theme.percent}%`, background: kind === "praise" ? "var(--viz-1)" : "var(--viz-2)" }} />
            </span>
          </span>
          <ChevronDown className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className="flex flex-col gap-2 border-t border-line p-3">
          <ul aria-label={`Reviews behind ${theme.label.toLowerCase()} ${kind}`} className="flex flex-col gap-2">
            {shown.map((review) => (
              <ReviewItem key={review.id} review={review} />
            ))}
          </ul>
          {button}
        </div>
      </details>
    </li>
  );
}

function Column({ title, kind, themes }: { title: string; kind: Kind; themes: ThemeView[] }) {
  const heading = useId();
  return (
    <section aria-labelledby={heading} className="min-w-0">
      <h3 id={heading} className="text-[15px] font-semibold">
        {title}
      </h3>
      {themes.length ? (
        <ul className="mt-2 flex flex-col gap-2">
          {themes.map((theme) => (
            <ThemeItem key={theme.theme} theme={theme} kind={kind} />
          ))}
        </ul>
      ) : (
        <p className="mt-2 rounded-2xl border border-dashed border-line-strong p-3 text-[14px] text-muted">
          {NOT_ENOUGH}. A theme is shown once at least {MIN_REVIEWS} reviews say it.
        </p>
      )}
    </section>
  );
}

function Fix({ result, working }: { result: ThemesView; working: boolean }) {
  const heading = useId();
  const { fix } = result;
  return (
    <section aria-labelledby={heading} className="mt-3 rounded-2xl bg-accent-soft p-3 sm:p-4" data-testid="theme-fix">
      <h3 id={heading} className="flex items-center gap-1.5 text-[15px] font-semibold">
        <Wrench className="size-4 text-accent" aria-hidden="true" />
        One thing to fix{fix ? `: ${fix.label.toLowerCase()}` : ""}
      </h3>
      {fix ? (
        <>
          <p className="mt-1 text-[16px]">{fix.suggestion ?? (working ? "Writing a suggestion…" : "No suggestion has been written for this yet.")}</p>
          <p className="mt-1 text-[13px]">
            It’s the most common complaint: {fix.statement}.{" "}
            <a
              href={`#complaint-${fix.theme}`}
              className="font-semibold underline underline-offset-2"
              onClick={() => {
                const el = document.getElementById(`complaint-${fix.theme}`);
                if (el instanceof HTMLDetailsElement) el.open = true;
              }}
            >
              See those reviews
            </a>
          </p>
        </>
      ) : (
        <p className="mt-1 text-[14px]">
          {NOT_ENOUGH}. This appears once at least {MIN_REVIEWS} reviews make the same complaint.
        </p>
      )}
    </section>
  );
}

export function ThemesScreen() {
  const { state, loadError, reload, refresh, working, error } = useThemes();
  if (loadError) return <LoadError title="This didn’t load" message={loadError} onRetry={reload} />;
  if (!state) return <TabSkeleton tab="customers" label="Loading what customers keep saying…" />;
  const result = state.result;

  return (
    <div className="flex flex-col gap-3">
      <p>
        <Link href={tabHref("customers")} className="inline-flex min-h-8 items-center gap-1 rounded-md text-[13px] font-semibold text-accent">
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          Back to Customers
        </Link>
      </p>
      <Box
        title="What customers keep saying"
        aside={
          state.aiConfigured && state.pending > 0 && !error ? (
            <button type="button" className={smallButton} onClick={refresh} disabled={working}>
              {working ? "Reading…" : `Read ${state.pending} new ${state.pending === 1 ? "review" : "reviews"}`}
            </button>
          ) : undefined
        }
      >
        <div data-testid="themes-screen" aria-busy={working}>
          <p className="mt-1 text-[13px] text-muted">From {state.business}’s own reviews. Only you can see this, and nothing is posted or sent.</p>

          {working && (
            <p role="status" className="mt-3 flex items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-[14px]">
              <Spinner className="size-4 shrink-0" />
              {result ? "Reading new reviews…" : "Reading your reviews. This can take a minute or two."}
            </p>
          )}
          {error && (
            <div className="mt-3" data-testid="themes-error">
              <Notice tone="error" title="The reading didn’t finish">
                {error}
              </Notice>
              <button type="button" className={cn(smallButton, "mt-2")} onClick={refresh}>
                Try again
              </button>
            </div>
          )}

          {!state.hasReviews ? (
            <div className="mt-3 rounded-2xl border border-dashed border-line-strong p-4 text-[14px]" data-testid="themes-empty">
              <p className="font-semibold">No reviews yet</p>
              <p className="mt-1 text-muted">
                Reviews get here when you upload a CSV with a date, a star rating and the words of each review. A direct Google connection isn’t available yet, because Google has to approve it. As soon as there are reviews, this page reads them by itself.
              </p>
              <Link href={DATA_PATH} className={cn(smallButton, "mt-3")}>
                Upload your reviews
              </Link>
            </div>
          ) : result ? (
            <>
              <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted">
                <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold tracking-wide text-fg uppercase">
                  {result.mode === "ai" && <Sparkles className="size-3 text-accent" aria-hidden="true" />}
                  {result.mode === "ai" ? "AI tagged, counted by code" : "Fixed rules"}
                </span>
                <span data-testid="themes-basis">{basedOn(result.basis, result.updatedAt)}</span>
              </p>
              <Fix result={result} working={working} />
              <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
                <Column title="Top praise" kind="praise" themes={result.praise} />
                <Column title="Top complaints" kind="complaint" themes={result.complaints} />
              </div>
              <details className="mt-4 text-[13px] text-muted">
                <summary className="min-h-8 cursor-pointer rounded-md font-semibold text-accent">How this was worked out</summary>
                <div className="mt-1 flex flex-col gap-1">
                  <p>{result.label}</p>
                  <p>
                    A theme and a quote are picked out of each review{result.mode === "ai" ? " by AI" : ""}; each quote is checked to be in the review. All counting and ranking is done by code, over your newest written reviews.
                  </p>
                  {result.ratingOnly > 0 && <p>{result.ratingOnly} reviews with a star rating and no words aren’t counted.</p>}
                  {result.notes.map((note) => (
                    <p key={note}>{note}</p>
                  ))}
                  {result.runId && <p>Audit run {result.runId}</p>}
                </div>
              </details>
            </>
          ) : (
            !working &&
            !error && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-[14px]">
                <p>Your reviews haven’t been read yet.</p>
                <button type="button" className={smallButton} onClick={refresh}>
                  Read them now
                </button>
              </div>
            )
          )}
        </div>
      </Box>
    </div>
  );
}
