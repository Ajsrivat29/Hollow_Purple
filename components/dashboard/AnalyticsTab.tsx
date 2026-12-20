"use client";

import { DateRangeBar } from "@/components/analytics/DateRange";
import { Compare, Traffic, Website } from "@/components/analytics/sections";
import { cn } from "@/components/ui";
import { DemoNote, LoadError, TabSkeleton } from "./parts";
import { useInsights, useRangedDashboard, useStore } from "./store";

export function AnalyticsTab() {
  const { range, setRange } = useStore();
  const numbers = useRangedDashboard();
  const { insights } = useInsights();
  const board = numbers.data;

  if (!board) {
    return numbers.error ? <LoadError title="Your numbers didn’t load" message={numbers.error} onRetry={numbers.retry} /> : <TabSkeleton tab="analytics" label="Loading your numbers…" />;
  }
  const ai = insights.view?.mode === "ai";
  const summaries = insights.view?.summaries ?? {};
  return (
    <div className="flex flex-col gap-3">
      <DemoNote demo={board.demo} />
      <DateRangeBar board={board} query={range} onChange={setRange} refreshing={numbers.refreshing} failed={numbers.error} onRetry={numbers.retry} downloads />
      <Compare compare={board.compare} />
      <div className={cn("grid items-start gap-3 transition-opacity lg:grid-cols-2", numbers.refreshing && "opacity-60")} aria-busy={numbers.refreshing}>
        <Traffic data={board.heatmap} summary={summaries.traffic} ai={ai} />
        <Website data={board.web} summary={summaries.web} ai={ai} />
      </div>
    </div>
  );
}
