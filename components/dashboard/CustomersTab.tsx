"use client";

import { DateRangeBar } from "@/components/analytics/DateRange";
import { Customers, Reviews } from "@/components/analytics/sections";
import { SlowReplies } from "@/components/radar/Counter";
import { RadarPanel } from "@/components/radar/RadarPanel";
import { ThemesCard } from "@/components/themes/ThemesCard";
import { cn } from "@/components/ui";
import { DemoNote, LoadError, TabSkeleton } from "./parts";
import { useInsights, useRadar, useRangedDashboard, useStore } from "./store";

export function CustomersTab() {
  const { range, setRange } = useStore();
  const numbers = useRangedDashboard();
  const radar = useRadar();
  const { insights } = useInsights();
  const board = numbers.data;

  // Both together, so one arriving late doesn't push the other about.
  if ((!board && !numbers.error) || (!radar.data && !radar.error)) return <TabSkeleton tab="customers" label="Loading your customers…" />;

  const ai = insights.view?.mode === "ai";
  const summaries = insights.view?.summaries ?? {};
  return (
    <div className="flex flex-col gap-3">
      <DemoNote demo={board?.demo ?? false} />
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <RadarPanel radar={radar} />
        <div className="flex min-w-0 flex-col gap-3">
          <ThemesCard />
          {radar.data && <SlowReplies counter={radar.data.board.counter} />}
          {board ? (
            <>
              <DateRangeBar board={board} query={range} onChange={setRange} refreshing={numbers.refreshing} failed={numbers.error} onRetry={numbers.retry} />
              <div className={cn("flex flex-col gap-3 transition-opacity", numbers.refreshing && "opacity-60")} aria-busy={numbers.refreshing}>
                <Reviews data={board.reviews} summary={summaries.reviews} ai={ai} />
                <Customers data={board.customers} summary={summaries.customers} ai={ai} />
              </div>
            </>
          ) : (
            <LoadError title="Your numbers didn’t load" message={numbers.error ?? ""} onRetry={numbers.retry} />
          )}
        </div>
      </div>
    </div>
  );
}
