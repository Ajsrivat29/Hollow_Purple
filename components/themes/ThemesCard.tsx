"use client";

import { ArrowRight, Sparkles, ThumbsDown, ThumbsUp, Wrench } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { smallButton } from "@/components/analytics/parts";
import { Box } from "@/components/dashboard/parts";
import { cn, Spinner } from "@/components/ui";
import { DATA_PATH, THEMES_PATH } from "@/lib/dashboard/tabs";
import type { ThemeView } from "@/lib/themes/types";
import { basedOn, NOT_ENOUGH, useThemes } from "./useThemes";

const link = "font-semibold text-accent underline underline-offset-2";

function Part({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="min-w-0 rounded-xl bg-surface-2 px-2.5 py-1.5">
      <p className="flex items-center gap-1 text-[12px] font-semibold text-muted">
        {icon}
        {title}
      </p>
      {children}
    </div>
  );
}

function Top({ theme, kind }: { theme: ThemeView | undefined; kind: "praise" | "complaint" }) {
  if (!theme) return <p className="text-[13px] leading-snug text-muted">{NOT_ENOUGH}</p>;
  return (
    <p className="text-[13px] leading-snug">
      <Link href={`${THEMES_PATH}#${kind}-${theme.theme}`} className="font-semibold underline decoration-line-strong underline-offset-2 hover:decoration-accent">
        {theme.label}
      </Link>
      <span className="block text-muted">
        {theme.count} of {theme.total} reviews
      </span>
    </p>
  );
}

/** The short version, for the Overview and Customers pages. */
export function ThemesCard() {
  const { state, loadError, reload, refresh, working, error } = useThemes();
  const result = state?.result;
  const praise = result?.praise[0];
  const complaint = result?.complaints[0];

  return (
    <Box
      title="What customers keep saying"
      aside={
        <Link href={THEMES_PATH} className="inline-flex items-center gap-1 rounded-md text-[13px] font-semibold text-accent">
          See the reviews<span className="sr-only"> behind what customers keep saying</span>
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </Link>
      }
    >
      <div data-testid="themes-card" aria-busy={working || (!state && !loadError)}>
        {loadError ? (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px]">
            <p role="alert">{loadError}</p>
            <button type="button" className={smallButton} onClick={reload}>
              Try again
            </button>
          </div>
        ) : !state ? (
          <div className="mt-2">
            <p role="status" className="sr-only">
              Loading what customers keep saying…
            </p>
            <div aria-hidden="true" className="h-14 animate-pulse rounded-xl bg-surface-2" />
          </div>
        ) : !state.hasReviews ? (
          <p className="mt-2 text-[14px] text-muted" data-testid="themes-empty">
            No reviews yet. Upload a CSV of your reviews under{" "}
            <Link href={DATA_PATH} className={link}>
              Your data
            </Link>
            , and praise, complaints and one thing to fix appear here by themselves.
          </p>
        ) : result ? (
          <>
            <div className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,3fr)_minmax(0,3fr)_minmax(0,6fr)]">
              <Part icon={<ThumbsUp className="size-3.5" aria-hidden="true" />} title="Top praise">
                <Top theme={praise} kind="praise" />
              </Part>
              <Part icon={<ThumbsDown className="size-3.5" aria-hidden="true" />} title="Top complaint">
                <Top theme={complaint} kind="complaint" />
              </Part>
              <Part icon={<Wrench className="size-3.5" aria-hidden="true" />} title="One thing to fix">
                <p className={cn("line-clamp-3 text-[13px] leading-snug", !result.fix?.suggestion && "text-muted")}>
                  {!result.fix ? NOT_ENOUGH : (result.fix.suggestion ?? (working ? "Writing a suggestion…" : `${result.fix.label}: no suggestion written yet.`))}
                </p>
              </Part>
            </div>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted">
              <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 text-[11px] font-semibold tracking-wide text-fg uppercase">
                {result.mode === "ai" && <Sparkles className="size-3 text-accent" aria-hidden="true" />}
                {result.mode === "ai" ? "AI tagged" : "Fixed rules"}
              </span>
              <span>{basedOn(result.basis, result.updatedAt)}</span>
              {working && (
                <span role="status" className="inline-flex items-center gap-1">
                  <Spinner className="size-3" />
                  Reading new reviews…
                </span>
              )}
            </p>
          </>
        ) : working ? (
          <p role="status" className="mt-2 flex min-h-14 items-center gap-2 rounded-xl bg-surface-2 px-3 text-[14px]">
            <Spinner className="size-4" />
            Reading your reviews. This can take a minute or two.
          </p>
        ) : !error ? (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[14px]">
            <p>Your reviews haven’t been read yet.</p>
            <button type="button" className={smallButton} onClick={refresh}>
              Read them now
            </button>
          </div>
        ) : null}
        {error && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px]" data-testid="themes-error">
            <p role="alert" className="min-w-0">
              {error}
            </p>
            <button type="button" className={smallButton} onClick={refresh}>
              Try again
            </button>
          </div>
        )}
      </div>
    </Box>
  );
}
