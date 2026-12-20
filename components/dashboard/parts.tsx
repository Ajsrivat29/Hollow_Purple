"use client";

import { ChevronDown } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { smallButton } from "@/components/analytics/parts";
import { Card, Notice } from "@/components/builder/fields";
import { cn } from "@/components/ui";
import type { TabId } from "@/lib/dashboard/tabs";

/** A compact card with a heading, for screens that have to fit. */
export function Box({ title, aside, children, className, id }: { title: string; aside?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  const heading = useId();
  return (
    <section id={id} aria-labelledby={heading} className={cn("min-w-0 rounded-[22px] border border-line bg-surface p-4 shadow-soft sm:p-5", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={heading} className="font-display text-lg leading-tight font-semibold tracking-tight">
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function DemoNote({ demo }: { demo: boolean }) {
  if (!demo) return null;
  return (
    <p className="flex min-w-0 items-start gap-2 text-[13px] leading-5 text-muted">
      <span className="shrink-0 rounded-full border border-dashed border-line-strong px-2 text-[11px] font-semibold tracking-wide uppercase">Demo data</span>
      <span>
        These numbers are made up to show how the page works.<span className="max-sm:hidden"> Sections say where their numbers come from.</span>
      </span>
    </p>
  );
}

export function LoadError({ title, message, onRetry }: { title: string; message: string; onRetry: () => void }) {
  return (
    <Card>
      <Notice tone="error" title={title}>
        {message}
      </Notice>
      <button type="button" className={cn(smallButton, "mt-3")} onClick={onRetry}>
        Try again
      </button>
    </Card>
  );
}

/** Extra detail kept out of the way until asked for. */
export function More({ about, children, className }: { about: string; children: ReactNode; className?: string }) {
  return (
    <details className={cn("group/more mt-3", className)}>
      <summary className="inline-flex min-h-8 cursor-pointer list-none items-center gap-1 rounded-md text-[13px] font-semibold text-accent [&::-webkit-details-marker]:hidden">
        <span className="group-open/more:hidden">Show more: {about}</span>
        <span className="hidden group-open/more:inline">Show less</span>
        <ChevronDown className="size-3.5 transition-transform group-open/more:rotate-180" aria-hidden="true" />
      </summary>
      {children}
    </details>
  );
}

/** The first few of a long list, and a button for the rest. */
export function usePaged<T>(items: T[], size: number) {
  const [all, setAll] = useState(false);
  const hidden = items.length - size;
  const button =
    hidden > 0 ? (
      <button type="button" className={cn(smallButton, "self-start")} aria-expanded={all} onClick={() => setAll(!all)}>
        {all ? "Show fewer" : `Show more (${hidden})`}
      </button>
    ) : null;
  return { shown: all ? items : items.slice(0, size), button };
}

const SHAPES: Record<TabId, { columns: string; blocks: string[] }> = {
  overview: { columns: "grid-cols-2 sm:grid-cols-3 lg:grid-cols-6", blocks: [...Array<string>(6).fill("h-[104px]")] },
  analytics: { columns: "lg:grid-cols-2", blocks: ["h-60 lg:col-span-2", "h-[420px]", "h-[420px]"] },
  customers: { columns: "lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]", blocks: ["h-[480px]", "h-[480px]"] },
  promotions: { columns: "lg:grid-cols-2", blocks: ["h-80", "h-80"] },
  "ai-tools": { columns: "lg:grid-cols-2", blocks: ["h-64 lg:col-span-2", "h-24", "h-24"] },
  website: { columns: "lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]", blocks: ["h-[460px]", "h-[460px]"] },
  settings: { columns: "md:grid-cols-2 xl:grid-cols-3", blocks: ["h-[420px]", "h-[420px]", "h-[420px]"] },
};

const block = "animate-pulse rounded-[22px] border border-line bg-surface-2";

/** Grey shapes where a tab's content is about to be, so nothing jumps when it arrives. */
export function TabSkeleton({ tab, label = "Loading your dashboard…" }: { tab: TabId; label?: string }) {
  const shape = SHAPES[tab];
  return (
    <div data-testid="loading">
      <p role="status" className="sr-only">
        {label}
      </p>
      <div aria-hidden="true" className="flex flex-col gap-3">
        <div className="h-5 w-72 max-w-full animate-pulse rounded-full bg-surface-2" />
        <div className={cn("grid gap-3", shape.columns)}>
          {shape.blocks.map((height, i) => (
            <div key={i} className={cn(block, height)} />
          ))}
        </div>
        {tab === "overview" && (
          <div className="grid gap-3 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
            <div className={cn(block, "h-[470px]")} />
            <div className={cn(block, "h-[470px]")} />
          </div>
        )}
      </div>
    </div>
  );
}
