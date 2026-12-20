"use client";

import { ArrowUp, ExternalLink, Footprints, Route, X } from "lucide-react";
import { useMemo, useState } from "react";

import { Sheet } from "@/components/Sheet";
import { primaryButton, secondaryButton } from "@/components/builder/fields";
import { MAX_ROUTE_STOPS, routeDirections, shorterRoute, type RouteStop } from "@/lib/local-route";
import { cn } from "@/components/ui";

export function RoutePlanner({ open, stops, onClose, onChange }: {
  open: boolean; stops: RouteStop[]; onClose: () => void; onChange: (stops: RouteStop[]) => void;
}) {
  const [mode, setMode] = useState<"walking" | "driving">("walking");
  const suggested = useMemo(() => shorterRoute(stops), [stops]);
  const offerSort = suggested.some(({ id }, index) => id !== stops[index]?.id);
  const directions = routeDirections(stops, mode);

  return (
    <Sheet open={open} onClose={onClose} labelledBy="route-planner-title">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-6 sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <div className="rounded-2xl bg-accent-soft p-3 text-accent"><Route className="size-5" aria-hidden="true" /></div>
          <button data-autofocus type="button" onClick={onClose} aria-label="Close route planner" className="rounded-full border border-line p-2 text-muted hover:text-fg">
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
        <h2 id="route-planner-title" className="mt-5 font-display text-3xl text-fg">Your local route</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          {stops.length ? `${stops.length} of ${MAX_ROUTE_STOPS} stops` : `Add up to ${MAX_ROUTE_STOPS} businesses to plan an outing.`}
        </p>
        {stops.length ? (
          <>
            <ol className="my-6 divide-y divide-line rounded-2xl border border-line bg-surface-2">
              {stops.map((stop, index) => (
                <li key={stop.id} className="flex items-center gap-3 p-3 sm:p-4">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-bold text-accent">{index + 1}</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-fg">{stop.name}</p>
                    <p className="mt-0.5 text-xs text-muted">{stop.address || stop.typeLabel}</p>
                  </div>
                  {index > 0 && <button type="button" className="rounded-lg p-2 text-muted hover:bg-surface hover:text-fg" aria-label={`Move ${stop.name} earlier`} onClick={() => {
                    const next = [...stops];
                    [next[index - 1], next[index]] = [next[index], next[index - 1]];
                    onChange(next);
                  }}><ArrowUp className="size-4" aria-hidden="true" /></button>}
                  <button type="button" className="rounded-lg p-2 text-muted hover:bg-surface hover:text-fg" aria-label={`Remove ${stop.name}`} onClick={() => onChange(stops.filter(({ id }) => id !== stop.id))}>
                    <X className="size-4" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ol>
            {offerSort && <div className="mb-5">
              <button type="button" className={secondaryButton} onClick={() => onChange(suggested)}>Reorder by distance</button>
              <p className="mt-2 text-xs text-muted">Uses straight-line distance and keeps your first stop.</p>
            </div>}
            <div role="group" aria-label="Travel mode" className="mb-4 flex w-fit gap-1 rounded-full border border-line bg-surface-2 p-1">
              {(["walking", "driving"] as const).map((value) => (
                <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)} className={cn(
                  "rounded-full px-4 py-2 text-sm font-medium capitalize", mode === value ? "bg-surface text-fg shadow-soft" : "text-muted hover:text-fg",
                )}>{value}</button>
              ))}
            </div>
            {directions && <a href={directions} target="_blank" rel="noopener noreferrer" className={cn(primaryButton, "self-start")}>
              Open in Google Maps <ExternalLink className="size-4" aria-hidden="true" />
            </a>}
          </>
        ) : (
          <div className="mt-6 rounded-2xl border border-line bg-surface-2 p-5">
            <Footprints className="size-5 text-accent" aria-hidden="true" />
            <p className="mt-3 text-sm text-muted">Use <strong className="text-fg">Add stop</strong> on any listing to get started.</p>
            <button type="button" onClick={onClose} className={cn(secondaryButton, "mt-4")}>Back to browsing</button>
          </div>
        )}
      </div>
    </Sheet>
  );
}
