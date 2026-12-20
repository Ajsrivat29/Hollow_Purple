"use client";

import { Download, FileText } from "lucide-react";
import { useState, type FormEvent } from "react";

import { inputBase, primaryButton } from "@/components/builder/fields";
import { Chip, cn, Spinner } from "@/components/ui";
import { HISTORY_DAYS, type Dashboard, type RangeKey, type RangeQuery } from "@/lib/analytics/types";
import { rangeParams } from "./api";
import { smallButton } from "./parts";

const PRESETS: { key: RangeKey; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "7d", label: "7 days" },
  { key: "30d", label: "30 days" },
  { key: "custom", label: "Custom" },
];

const daysBefore = (day: string, count: number) => new Date(Date.parse(`${day}T12:00:00Z`) - count * 86_400_000).toISOString().slice(0, 10);

function DateRangePicker({ query, today, onChange }: { query: RangeQuery; today: string; onChange: (query: RangeQuery) => void }) {
  const [custom, setCustom] = useState(query.range === "custom");
  const [from, setFrom] = useState(query.from ?? daysBefore(today, 13));
  const [to, setTo] = useState(query.to ?? today);
  const [error, setError] = useState<string | null>(null);
  // The dates are shared between tabs, so follow a choice made elsewhere.
  const [seen, setSeen] = useState(query);
  if (seen !== query) {
    setSeen(query);
    setCustom(query.range === "custom");
    if (query.from) setFrom(query.from);
    if (query.to) setTo(query.to);
  }

  function apply(e: FormEvent) {
    e.preventDefault();
    if (!from || !to) return setError("Pick both dates.");
    if (from > to) return setError("The start date is after the end date.");
    setError(null);
    onChange({ range: "custom", from, to });
  }

  const date = (label: string, value: string, set: (v: string) => void) => (
    <label className="flex flex-col gap-1 text-[13px] font-semibold">
      {label}
      <input type="date" className={cn(inputBase, "w-[10.5rem]")} value={value} min={daysBefore(today, HISTORY_DAYS - 1)} max={today} onChange={(e) => set(e.target.value)} />
    </label>
  );

  return (
    <div className="contents">
      <div role="group" aria-label="Dates shown" className="flex flex-wrap gap-2">
        {PRESETS.map((p) => (
          <Chip
            key={p.key}
            active={custom ? p.key === "custom" : query.range === p.key}
            onClick={() => {
              setCustom(p.key === "custom");
              setError(null);
              if (p.key !== "custom") onChange({ range: p.key });
            }}
          >
            {p.label}
          </Chip>
        ))}
      </div>
      {custom && (
        <form onSubmit={apply} className="order-last flex basis-full flex-wrap items-end gap-2" aria-label="Custom dates">
          {date("From", from, setFrom)}
          {date("To", to, setTo)}
          <button type="submit" className={primaryButton}>
            Show
          </button>
          {error && (
            <p role="alert" className="basis-full text-[13px] font-medium text-danger">
              {error}
            </p>
          )}
        </form>
      )}
    </div>
  );
}

interface Props {
  board: Dashboard;
  query: RangeQuery;
  onChange: (query: RangeQuery) => void;
  refreshing: boolean;
  /** Why the chosen dates couldn't be shown. */
  failed: string | null;
  onRetry: () => void;
  /** Offer the dates shown as a file to keep. */
  downloads?: boolean;
}

/** One row of date controls, above everything it changes. */
export function DateRangeBar({ board, query, onChange, refreshing, failed, onRetry, downloads }: Props) {
  const params = rangeParams(refreshing || failed ? { range: board.range.key, from: board.range.from, to: board.range.to } : query);
  const label = board.range.label.toLowerCase().startsWith("last") ? board.range.label.toLowerCase() : board.range.label;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <DateRangePicker query={query} today={board.today.day} onChange={onChange} />
      <p role="status" className="flex items-center gap-2 text-[13px] text-muted">
        {refreshing ? (
          <>
            <Spinner />
            Updating…
          </>
        ) : failed ? null : (
          `Showing ${label}.`
        )}
      </p>
      {downloads && (
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          <a className={smallButton} href={`/api/analytics/export?format=csv&${params}`} download>
            <Download className="size-4" aria-hidden="true" />
            Download CSV
          </a>
          <a className={smallButton} href={`/api/analytics/export?format=pdf&${params}`} download>
            <FileText className="size-4" aria-hidden="true" />
            Download PDF
          </a>
        </div>
      )}
      {failed && (
        <p role="alert" className="basis-full text-[13px] font-medium text-danger">
          Couldn’t show those dates. {failed}{" "}
          <button type="button" className="font-semibold underline underline-offset-2" onClick={onRetry}>
            Try again
          </button>
        </p>
      )}
    </div>
  );
}
