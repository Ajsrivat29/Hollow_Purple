"use client";

import { ArrowDownRight, ArrowRight, ArrowUpRight, ChevronDown, Sparkles } from "lucide-react";
import Link from "next/link";
import { useId, type ReactNode } from "react";

import { Card, secondaryButton } from "@/components/builder/fields";
import { cn } from "@/components/ui";
import type { Change, CitedText, DataOrigin, Unit } from "@/lib/analytics/types";
import { DATA_PATH } from "@/lib/dashboard/tabs";

export const SOURCES_ANCHOR = "your-data";
export const smallButton = cn(secondaryButton, "h-9 px-4 text-[13px]");

export const formatValue = (value: number, unit: Unit) =>
  unit === "money" ? `$${Math.round(value).toLocaleString("en-US")}` : unit === "rating" ? value.toFixed(1) : value.toLocaleString("en-US");

/** "2026-12-03" as "Dec 3". Read as a calendar day, not a moment, so no time zone can shift it. */
export const formatMonthDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

const ORIGIN: Record<DataOrigin, string> = { demo: "Demo data", upload: "Your CSV", live: "Recorded", none: "Not connected" };

export function OriginBadge({ origin }: { origin: DataOrigin }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold tracking-wide uppercase",
        origin === "demo" ? "border border-dashed border-line-strong text-muted" : "bg-surface-2 text-muted",
      )}
    >
      {ORIGIN[origin]}
    </span>
  );
}

export function Panel({ title, origin, children, className, intro }: { title: string; origin?: DataOrigin; intro?: ReactNode; children: ReactNode; className?: string }) {
  const id = useId();
  return (
    <Card className={cn("min-w-0", className)}>
      <section aria-labelledby={id}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id={id} className="text-[19px] font-semibold tracking-tight">
            {title}
          </h2>
          {origin && origin !== "none" && <OriginBadge origin={origin} />}
        </div>
        {intro && <div className="mt-1 text-[14px] text-muted">{intro}</div>}
        {children}
      </section>
    </Card>
  );
}

/** An arrow and words, so the direction never depends on colour. */
export function Delta({ change, since }: { change: Change; since?: string }) {
  const Icon = change.direction === "up" ? ArrowUpRight : change.direction === "down" ? ArrowDownRight : change.direction === "flat" ? ArrowRight : null;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1 text-[13px] text-muted">
      <span className={cn("font-medium", change.direction === "up" && "text-accent", change.direction === "down" && "text-danger")}>
        {Icon && <Icon className="mr-0.5 inline size-3.5 align-[-2px]" aria-hidden="true" />}
        {change.text}
      </span>
      {since && change.direction !== "none" && <span>{since}</span>}
    </span>
  );
}

export function Stat({ label, value, children }: { label: string; value: ReactNode; children?: ReactNode }) {
  return (
    <div className="min-w-0 rounded-2xl bg-surface-2 p-4">
      <p className="text-[13px] text-muted">{label}</p>
      <p className="mt-0.5 text-[30px] leading-tight font-semibold tracking-tight">{value}</p>
      {children && <div className="mt-0.5">{children}</div>}
    </div>
  );
}

/** What to do when a source isn't connected. */
export function Connect({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-3 rounded-2xl border border-dashed border-line-strong p-4 text-[14px]">
      <p className="font-semibold">{title}</p>
      <p className="mt-1 text-muted">{children}</p>
      <Link href={DATA_PATH} className={cn(smallButton, "mt-3")}>
        Connect this source
      </Link>
    </div>
  );
}

/** The numbers a sentence was built from. */
export function Numbers({ facts, label = "The numbers behind this" }: { facts: CitedText["facts"]; label?: string }) {
  if (!facts.length) return null;
  return (
    <details className="group mt-1.5 text-[13px]">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-md font-medium text-muted hover:text-fg [&::-webkit-details-marker]:hidden">
        {label}
        <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <dl className="mt-1.5 grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 rounded-xl bg-surface-2 p-3">
        {facts.map((f) => (
          <div key={f.id} className="contents">
            <dt className="text-muted">{f.label}</dt>
            <dd className="text-right font-medium">{f.value}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

export function AiTag({ ai, label }: { ai: boolean; label?: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold tracking-wide text-fg uppercase">
      {ai && <Sparkles className="size-3 text-accent" aria-hidden="true" />}
      {label ?? (ai ? "AI generated" : "Automatic summary")}
    </span>
  );
}

/** A section's one-line summary, labelled and with its numbers. */
export function Summary({ summary, ai }: { summary: CitedText | undefined; ai: boolean }) {
  if (!summary) return null;
  return (
    <div className="mt-2">
      <p className="text-[15px]">
        <span className="mr-2 align-[1px]">
          <AiTag ai={ai} />
        </span>
        {summary.text}
      </p>
      <Numbers facts={summary.facts} />
    </div>
  );
}

/** The same figures as a table, for screen readers and anyone who prefers numbers. */
export function DataTable({ caption, head, rows, label = "Show more: table" }: { caption: string; head: string[]; rows: (string | number)[][]; label?: string }) {
  return (
    <details className="group mt-3 text-[13px]">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-md font-medium text-muted hover:text-fg [&::-webkit-details-marker]:hidden">
        {label}
        <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="mt-2 max-h-72 overflow-auto rounded-xl border border-line" tabIndex={0} role="region" aria-label={caption}>
        <table className="w-full border-collapse tabular-nums">
          <caption className="sr-only">{caption}</caption>
          <thead className="sticky top-0 bg-surface-2">
            <tr>
              {head.map((h, i) => (
                <th key={h} scope="col" className={cn("px-3 py-1.5 font-semibold", i ? "text-right" : "text-left")}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r} className="border-t border-line">
                {row.map((cell, i) =>
                  i === 0 ? (
                    <th key={i} scope="row" className="px-3 py-1.5 text-left font-normal">
                      {cell}
                    </th>
                  ) : (
                    <td key={i} className="px-3 py-1.5 text-right">
                      {cell}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
