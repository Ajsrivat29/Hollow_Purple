"use client";

import { DateRangeBar } from "@/components/analytics/DateRange";
import { Customers, Reviews } from "@/components/analytics/sections";
import { ThemesCard } from "@/components/themes/ThemesCard";
import { cn } from "@/components/ui";
import { DemoNote, LoadError, TabSkeleton } from "./parts";
import { useInsights, useRangedDashboard, useStore } from "./store";

export function CustomersTab() {
  const { range, setRange } = useStore();
  const numbers = useRangedDashboard();
  const { insights } = useInsights();
  const board = numbers.data;

  if (!board && !numbers.error) return <TabSkeleton tab="customers" label="Loading your customers…" />;

  const ai = insights.view?.mode === "ai";
  const summaries = insights.view?.summaries ?? {};
  return (
    <div className="flex flex-col gap-3">
      <DemoNote demo={board?.demo ?? false} />
      <ThemesCard />
      {board ? (
        <>
          <DateRangeBar board={board} query={range} onChange={setRange} refreshing={numbers.refreshing} failed={numbers.error} onRetry={numbers.retry} />
          <div className={cn("grid items-start gap-3 transition-opacity lg:grid-cols-2", numbers.refreshing && "opacity-60")} aria-busy={numbers.refreshing}>
            <Reviews data={board.reviews} summary={summaries.reviews} ai={ai} />
            <Customers data={board.customers} summary={summaries.customers} ai={ai} />
          </div>
        </>
      ) : (
        <LoadError title="Your numbers didn’t load" message={numbers.error ?? ""} onRetry={numbers.retry} />
      )}
    </div>
  );
}
