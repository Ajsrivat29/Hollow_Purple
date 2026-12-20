"use client";

import { RotateCw, SearchX, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

import type { SearchError } from "@/hooks/useSearch";

function Panel({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="animate-fade-up rounded-[22px] border border-line bg-surface px-6 py-10 text-center shadow-soft sm:px-10">
      <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-surface-2 text-muted">{icon}</div>
      <h3 className="mt-4 text-lg font-semibold tracking-tight">{title}</h3>
      <div className="mx-auto mt-2 max-w-md text-[15px] leading-relaxed text-muted">{children}</div>
    </div>
  );
}

const buttonClass =
  "inline-flex h-9 items-center gap-1.5 rounded-full border border-line bg-surface px-4 text-[13px] font-medium text-fg transition-colors hover:border-line-strong hover:bg-surface-2";
const primaryClass =
  "inline-flex h-9 items-center gap-1.5 rounded-full bg-accent px-4 text-[13px] font-semibold text-accent-fg transition-colors hover:bg-accent-hover";

export function ErrorState({ error, onRetry }: { error: SearchError; onRetry: () => void }) {
  const title =
    error.code === "QUOTA_EXCEEDED" || error.code === "RATE_LIMITED"
      ? "Taking a short breather"
      : error.code === "PERMISSION_DENIED"
        ? "Google declined the request"
        : error.code === "NETWORK_ERROR"
          ? "Couldn’t reach the directory"
          : "Something went wrong";

  return (
    <Panel icon={<TriangleAlert className="size-5" aria-hidden="true" />} title={title}>
      <p>{error.message}</p>
      <button type="button" onClick={onRetry} className={`${primaryClass} mt-5`}>
        <RotateCw className="size-3.5" aria-hidden="true" />
        Try again
      </button>
    </Panel>
  );
}

interface EmptyProps {
  hiddenNoOffer: number;
  narrowTown: boolean;
  onShowAllOffers: () => void;
  onAllEssex: () => void;
  onReset: () => void;
}

export function EmptyState({
  hiddenNoOffer,
  narrowTown,
  onShowAllOffers,
  onAllEssex,
  onReset,
}: EmptyProps) {
  return (
    <Panel icon={<SearchX className="size-5" aria-hidden="true" />} title="No matches nearby">
      <p>Try loosening a filter or searching a little wider.</p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        {hiddenNoOffer > 0 && (
          <button type="button" className={buttonClass} onClick={onShowAllOffers}>
            Include places without offers ({hiddenNoOffer})
          </button>
        )}
        {narrowTown && (
          <button type="button" className={buttonClass} onClick={onAllEssex}>
            Search all of Essex County
          </button>
        )}
        <button type="button" className={primaryClass} onClick={onReset}>
          Clear search & filters
        </button>
      </div>
    </Panel>
  );
}
