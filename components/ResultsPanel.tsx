"use client";

import { ArrowDown, ArrowUpDown, CalendarClock, Sparkles } from "lucide-react";

import { ResultCard, ResultCardSkeleton } from "@/components/ResultCard";
import { EmptyState, ErrorState } from "@/components/StatusViews";
import { SlowLoadNote } from "@/components/SlowLoadNote";
import { GoogleMapsAttribution, OsmAttribution, SelectPill, Spinner } from "@/components/ui";
import { DISTANCE_SORT_OPTION, FREE_SORT_OPTIONS, SORT_OPTIONS } from "@/config/search";
import { TOWN_BY_ID } from "@/config/towns";
import type { SearchError } from "@/hooks/useSearch";
import type { DataSource, LatLng, PlaceSummary, SearchFilters, SortKey, TownId } from "@/lib/types";
import { visitTimeLabel } from "@/lib/visit-time";

interface Props {
  loading: boolean;
  error: SearchError | null;
  places: PlaceSummary[];
  hiddenNoOffer: number;
  source: DataSource | null;
  total: number | null;
  filters: SearchFilters;
  partial: boolean;
  town: TownId;
  sort: SortKey;
  highlightedId: string | null;
  hasMore: boolean;
  loadingMore: boolean;
  paginationError: SearchError | null;
  onSort: (sort: SortKey) => void;
  onOpen: (id: string) => void;
  onHover: (id: string | null) => void;
  onLoadMore: () => void;
  onRetry: () => void;
  onShowAllOffers: () => void;
  onAllEssex: () => void;
  onReset: () => void;
  visit?: string;
  routeIds: ReadonlySet<string>;
  routeFull: boolean;
  onRouteToggle: (place: PlaceSummary) => void;
  onCompare?: () => void;
  /** The visitor's location, while "Near me" is on. */
  near?: LatLng;
}

export function ResultsPanel(props: Props) {
  const { loading, error, places, town } = props;
  const townLabel = TOWN_BY_ID[town].label;
  const free = props.source === "osm";
  const hasRatings = props.source === "demo" || props.source === "google";
  const sortOptions = [...(props.near ? [DISTANCE_SORT_OPTION] : []), ...(hasRatings ? SORT_OPTIONS : FREE_SORT_OPTIONS)];
  // Without ratings or a location, an order that needs them reads as best match.
  const sortValue = sortOptions.some((o) => o.value === props.sort) ? props.sort : "rating";
  const count = props.total ?? places.length;
  const planned = visitTimeLabel(props.visit);
  const expired = props.paginationError?.code === "INVALID_REQUEST";

  let summary = "Searching…";
  if (!loading && !error) {
    summary = `${count.toLocaleString("en-US")} ${count === 1 ? "place" : "places"} ${town === "essex" ? "in Essex County" : `in ${townLabel}`}`;
  }

  return (
    <section aria-labelledby="results-title" className="min-w-0">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-x-5 gap-y-3 border-b border-line pb-4 sm:mb-5">
        <div className="min-w-0">
          <h2 id="results-title" className="font-display text-[1.85rem] leading-tight font-semibold tracking-[-0.035em] sm:text-[2.25rem]">
            {loading ? "Finding local favorites" : error ? "Results" : summary}
          </h2>
          {props.source && props.source !== "demo" && <div className="mt-1.5">
            {free ? <OsmAttribution prefix="Map data from" /> : <GoogleMapsAttribution />}
          </div>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!loading && !error && props.onCompare && <button type="button" aria-haspopup="dialog" onClick={props.onCompare}
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-accent/20 bg-accent-soft px-3 text-[13px] font-semibold text-accent transition-colors hover:border-accent">
            <Sparkles className="size-3.5" aria-hidden="true" /> Compare with AI
          </button>}
          <SelectPill
            label="Sort results"
            value={sortValue}
            icon={<ArrowUpDown className="size-3.5" aria-hidden="true" />}
            onChange={(e) => props.onSort(e.target.value as SortKey)}
          >
            {sortOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </SelectPill>
        </div>
      </div>

      {/* Screen-reader announcement of result changes. */}
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {loading ? "Loading results" : error ? error.message : summary}
      </p>

      {props.source === "demo" && !loading && (
        <p className="mb-3 rounded-2xl border border-line bg-surface-2 px-4 py-3 text-[13px] text-muted">
          <strong className="font-semibold text-fg">Demo mode.</strong> Listings and offers shown here are fictional.
        </p>
      )}
      {free && !loading && !error && (props.filters.minRating > 0 || props.filters.priceLevels.length > 0) && (
        <div className="mb-3 space-y-1 rounded-2xl border border-line bg-surface-2 px-4 py-3 text-[13px] text-muted">
          <p>Your rating and price filters don’t apply to OpenStreetMap listings.</p>
        </div>
      )}
      {planned && !loading && !error && <p className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-xl bg-accent-soft px-4 py-2.5 text-sm text-accent">
        <CalendarClock className="size-4" aria-hidden="true" />
        <strong>Open {planned}</strong><span>Regular hours, Eastern Time</span>
      </p>}
      {loading && <SlowLoadNote />}
      {props.partial && !loading && (
        <p className="mb-3 text-[13px] text-muted">Some categories couldn’t load just now, so results may be incomplete.</p>
      )}

      <div className="flex flex-col gap-3.5" aria-busy={loading}>
        {loading ? (
          Array.from({ length: 5 }, (_, i) => <ResultCardSkeleton key={i} index={i} />)
        ) : error ? (
          <ErrorState error={error} onRetry={props.onRetry} />
        ) : places.length === 0 ? (
          <EmptyState
            hiddenNoOffer={props.hiddenNoOffer}
            narrowTown={town !== "essex"}
            onShowAllOffers={props.onShowAllOffers}
            onAllEssex={props.onAllEssex}
            onReset={props.onReset}
          />
        ) : (
          places.map((p, i) => (
            <ResultCard
              key={p.id}
              place={p}
              index={i}
              highlighted={props.highlightedId === p.id}
              onOpen={props.onOpen}
              onHover={props.onHover}
              near={props.near}
              visitPlanned={!!planned}
              inRoute={props.routeIds.has(p.id)}
              routeFull={props.routeFull}
              onRouteToggle={props.onRouteToggle}
            />
          ))
        )}
      </div>

      {!loading && !error && props.hasMore && (
        <div className="mt-6 flex flex-col items-center gap-2">
          {props.total !== null && <p className="text-sm text-muted">
            Showing {places.length.toLocaleString("en-US")} of {props.total.toLocaleString("en-US")} places
          </p>}
          {props.paginationError && <p role="alert" className="text-center text-sm text-muted">
            {expired ? "The results changed. Refresh to keep exploring." : "More results couldn’t load. The listings above are still available."}
          </p>}
          <button
            type="button"
            onClick={expired ? props.onRetry : props.onLoadMore}
            disabled={props.loadingMore}
            className="inline-flex min-h-10 items-center gap-2 rounded-full border border-line bg-surface px-5 text-sm font-semibold transition-colors hover:border-accent hover:bg-accent-soft disabled:opacity-60"
          >
            {props.loadingMore ? <Spinner /> : <ArrowDown className="size-3.5" aria-hidden="true" />}
            {props.loadingMore ? "Loading more…" : expired ? "Refresh results" : props.paginationError ? "Try loading more again" : "Show more results"}
          </button>
        </div>
      )}
    </section>
  );
}
