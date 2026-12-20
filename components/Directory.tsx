"use client";

import { List, Map as MapIcon, MapPin, Route } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { CustomerMatchSheet } from "@/components/CustomerAssistant";
import { DetailSheet } from "@/components/DetailSheet";
import { FilterBar } from "@/components/FilterBar";
import { Hero } from "@/components/Hero";
import { PlacesMap } from "@/components/map/PlacesMap";
import { FIELD_DEFAULTS, ParsedSummary } from "@/components/ParsedSummary";
import { ResultCard } from "@/components/ResultCard";
import { ResultsPanel } from "@/components/ResultsPanel";
import { RoutePlanner } from "@/components/RoutePlanner";
import { SearchBar } from "@/components/SearchBar";
import { SiteHeader } from "@/components/SiteHeader";
import { VisitTimePicker } from "@/components/VisitTimePicker";
import { cn } from "@/components/ui";
import { DEFAULT_VIEW } from "@/config/search";
import { useBodyScrollLock } from "@/hooks/useBodyScrollLock";
import { useDirectoryState } from "@/hooks/useDirectoryState";
import { useLocalRoute } from "@/hooks/useLocalRoute";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useSearch } from "@/hooks/useSearch";
import { useUserLocation } from "@/hooks/useUserLocation";
import { supportsCustomerTools } from "@/lib/directory-place-id";
import { MAX_ROUTE_STOPS } from "@/lib/local-route";
import type { ParsedField } from "@/lib/parser";
import { sortPlaces } from "@/lib/sort";
import type { DataSource, PlaceSummary } from "@/lib/types";

export function Directory() {
  const params = useSearchParams();
  const [initialParams] = useState(() => new URLSearchParams(params.toString()));
  const { q, filters, fromText, view, setQuery, setFilter, setView, resetFilters } = useDirectoryState(initialParams);
  // If the Google map can't load, switch to the free map and free listings together.
  const [googleMapFailed, setGoogleMapFailed] = useState(false);
  const location = useUserLocation();
  const near = location.coords ?? undefined;
  const search = useSearch({ ...filters, ...view, near, freeOnly: googleMapFailed });
  const isDesktop = useMediaQuery("(min-width: 1024px)", true);

  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [selectedPlace, setSelectedPlace] = useState<PlaceSummary | null>(null);
  const [comparisonIds, setComparisonIds] = useState<string[]>([]);
  const [mobileView, setMobileView] = useState<"list" | "map">("list");
  const [mapVersion, setMapVersion] = useState(0);
  const [heroSearchVisible, setHeroSearchVisible] = useState(true);
  const [filtersHeight, setFiltersHeight] = useState(104);
  const [planner, setPlanner] = useState<"route" | "visit" | "match" | null>(null);
  const { stops, toggle, setStops } = useLocalRoute();
  const routeIds = useMemo(() => new Set(stops.map(({ id }) => id)), [stops]);
  const routeFull = stops.length >= MAX_ROUTE_STOPS;

  const heroSearchRef = useRef<HTMLDivElement>(null);
  const heroInputRef = useRef<HTMLInputElement>(null);
  const headerInputRef = useRef<HTMLInputElement>(null);
  const filtersRef = useRef<HTMLDivElement>(null);
  const listScrollTop = useRef(0);

  // ---- Derived results -------------------------------------------------------
  const source = search.data?.source ?? null;
  // Keep the same map while the next search loads (it shows no places meanwhile).
  const [lastSource, setLastSource] = useState<DataSource | null>(null);
  if (source && source !== lastSource) setLastSource(source);
  const mapSource = source ?? lastSource ?? (search.error ? "osm" : null);

  const fetched = useMemo(() => search.data?.places ?? [], [search.data]);
  // Free listings arrive already ranked; Google and demo results are ordered here.
  const visible = useMemo(
    () => (source === "osm" ? fetched : sortPlaces(fetched, view.sort, near)),
    [fetched, source, view.sort, near],
  );
  const matchIds = visible.filter((place) => !place.isChain && supportsCustomerTools(place.id)).slice(0, 8).map(({ id }) => id);

  const placesById = useMemo(() => new Map(fetched.map((p) => [p.id, p])), [fetched]);
  const activePlace = activeId ? (placesById.get(activeId) ?? null) : null;
  const highlightedId = hoveredId && placesById.has(hoveredId) ? hoveredId : activePlace?.id ?? null;
  const mobileMapOpen = !isDesktop && mobileView === "map";
  const showHeaderSearch = mobileMapOpen || !heroSearchVisible;
  useBodyScrollLock(mobileMapOpen);

  // ---- Effects ---------------------------------------------------------------
  // Show the compact header search once the hero search scrolls out of view.
  useEffect(() => {
    const el = heroSearchRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => setHeroSearchVisible(entry.isIntersecting), {
      rootMargin: "-56px 0px 0px 0px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Track the sticky filter bar height so the map can sit right under it.
  useEffect(() => {
    const el = filtersRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setFiltersHeight(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // "/" focuses search, like many directory sites.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest("input, textarea, select, [contenteditable], dialog") || document.querySelector("dialog[open]")) return;
      const input = showHeaderSearch ? headerInputRef.current : heroInputRef.current;
      if (!input) return;
      e.preventDefault();
      input.focus({ preventScroll: true });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showHeaderSearch]);

  useEffect(() => {
    if (mobileMapOpen) window.scrollTo({ top: 0, behavior: "instant" });
  }, [mobileMapOpen]);

  // ---- Handlers --------------------------------------------------------------
  const scrollToResults = useCallback(() => {
    document.getElementById("results")?.scrollIntoView({ block: "start" });
  }, []);

  const openPlace = useCallback((id: string) => {
    const place = placesById.get(id);
    if (place) setSelectedPlace(place);
  }, [placesById]);

  const onMarkerClick = useCallback(
    (id: string) => {
      setActiveId(id);
      if (isDesktop) {
        document.getElementById(`card-${id}`)?.scrollIntoView({ block: "center" });
      }
    },
    [isDesktop],
  );

  const onGoogleFail = useCallback(() => setGoogleMapFailed(true), []);

  // "Near me" sorts by distance once the browser answers; turning it off puts the usual order back.
  const toggleNearMe = () => {
    if (location.status === "on" || location.status === "locating") {
      location.clear();
      if (view.sort === "distance") setView({ sort: DEFAULT_VIEW.sort });
    } else {
      location.request(() => setView({ sort: "distance" }));
    }
  };

  const onClearParsed = useCallback(
    (field: ParsedField) => setFilter(field, FIELD_DEFAULTS[field] as never),
    [setFilter],
  );

  const toggleMobileView = () => {
    const next = mobileView === "list" ? "map" : "list";
    if (next === "map") listScrollTop.current = window.scrollY;
    setMobileView(next);
    setMapVersion((n) => n + 1);
    if (next === "list") {
      setActiveId(null);
      requestAnimationFrame(() => window.scrollTo({ top: listScrollTop.current, behavior: "instant" }));
    }
  };

  const stickyTop = 56 + filtersHeight; // header + filter bar

  return (
    <>
      {!mobileMapOpen && <a href="#results" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-3 focus:py-2">Skip to results</a>}
      <SiteHeader
        showSearch={showHeaderSearch}
        search={<SearchBar ref={headerInputRef} size="compact" value={q} onChange={setQuery} loading={search.loading} onSubmit={mobileMapOpen ? undefined : scrollToResults} />}
        action={<button type="button" aria-haspopup="dialog" onClick={() => setPlanner("route")}
          aria-label={`My route, ${stops.length} ${stops.length === 1 ? "stop" : "stops"}`}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 text-xs font-semibold text-fg transition-colors hover:border-line-strong hover:bg-surface-2 sm:px-3">
          <Route className="size-4 text-accent" aria-hidden="true" />
          <span className={cn("whitespace-nowrap", showHeaderSearch && "hidden sm:inline")}>My route</span>
          {stops.length > 0 && <span className="grid size-5 place-items-center rounded-full bg-accent-soft text-[11px] text-accent">{stops.length}</span>}
        </button>}
      />

      <main className={cn(mobileMapOpen && "min-h-[calc(100dvh-3.5rem)]")}>
        <div className={cn(mobileView === "map" && "hidden lg:block")}>
        <Hero
          search={
            <div ref={heroSearchRef}>
              <SearchBar ref={heroInputRef} value={q} onChange={setQuery} loading={search.loading} onSubmit={scrollToResults} />
            </div>
          }
          summary={<ParsedSummary filters={filters} fromText={fromText} onClear={onClearParsed} />}
          onExample={(example) => {
            setQuery(example);
            scrollToResults();
          }}
        />
        </div>

        <div ref={filtersRef} className="directory-filters sticky top-14 z-30 border-y border-line">
          <div className="mx-auto max-w-[1440px] px-4 py-2 sm:px-6 lg:px-8">
            <FilterBar
              filters={filters}
              view={view}
              location={location.status}
              onNearMe={toggleNearMe}
              hasRatings={mapSource === "google" || mapSource === "demo"}
              onFilter={setFilter}
              onView={setView}
              onPlanVisit={() => setPlanner("visit")}
            />
          </div>
        </div>

        <div
          id="results"
          tabIndex={-1}
          className="directory-results mx-auto grid max-w-[1440px] items-start gap-6 px-4 pt-6 pb-24 outline-none sm:px-6 lg:px-8 lg:pb-16"
          style={{ scrollMarginTop: filtersHeight }}
        >
          <div className={cn(mobileView === "map" && "hidden lg:block")}>
            <ResultsPanel
              loading={search.loading}
              error={search.error}
              places={visible}
              hiddenNoOffer={search.data?.hiddenNoOffer ?? 0}
              source={source}
              total={search.data?.total ?? null}
              filters={filters}
              partial={!!search.data?.partial}
              town={filters.town}
              sort={view.sort}
              highlightedId={highlightedId}
              hasMore={!!search.data?.nextCursor}
              loadingMore={search.loadingMore}
              paginationError={search.paginationError}
              onSort={(sort) => setView({ sort })}
              onOpen={openPlace}
              onHover={setHoveredId}
              onLoadMore={search.loadMore}
              onRetry={search.retry}
              onShowAllOffers={() => setView({ hasOffers: false })}
              onAllEssex={() => setFilter("town", "essex")}
              onReset={resetFilters}
              near={near}
              visit={view.visit}
              routeIds={routeIds}
              routeFull={routeFull}
              onRouteToggle={toggle}
              onCompare={matchIds.length >= 2 ? () => {
                setComparisonIds(matchIds);
                setPlanner("match");
              } : undefined}
            />
          </div>

          {/* Map: sticky column on desktop, full-screen layer on mobile when toggled. */}
          <div
            className={cn(
              "bg-surface lg:sticky lg:flex lg:h-[max(330px,calc(100dvh-var(--map-top)-3rem))] lg:flex-col lg:overflow-hidden lg:rounded-[24px] lg:border lg:border-line lg:shadow-soft",
              mobileView === "map" ? "fixed inset-x-0 bottom-0 z-20 block" : "hidden",
            )}
            style={
              {
                "--map-top": `${stickyTop}px`,
                top: isDesktop ? `calc(${stickyTop}px + 1.5rem)` : stickyTop,
              } as React.CSSProperties
            }
            aria-label="Map of results"
            role="region"
          >
            <div className="hidden shrink-0 items-center justify-between gap-2 border-b border-line px-5 py-3 lg:flex">
              <p className="flex items-center gap-2 font-display text-lg font-semibold"><MapPin className="size-4 text-clay" aria-hidden="true" /> Map view</p>
              {visible.length > 0 && <p className="text-xs text-muted">{visible.length} {visible.length === 1 ? "listing" : "listings"} shown</p>}
            </div>
            <div className="h-full min-h-0 lg:flex-1">
              {(isDesktop || mobileMapOpen) && <PlacesMap
                source={mapSource}
                onGoogleFail={onGoogleFail}
                places={visible}
                town={filters.town}
                highlightedId={highlightedId}
                visibleVersion={mapVersion + (isDesktop ? 1000 : 0)}
                onMarkerClick={onMarkerClick}
                onMarkerHover={setHoveredId}
              />}
            </div>

            {/* Mobile: preview of the tapped marker. */}
            {!isDesktop && mobileView === "map" && activePlace && (
              <div className="absolute inset-x-3 bottom-24 animate-fade-up">
                <ResultCard
                  place={activePlace}
                  index={0}
                  highlighted={false}
                  onOpen={openPlace}
                  onHover={() => {}}
                  near={near}
                  visitPlanned={!!view.visit}
                  inRoute={routeIds.has(activePlace.id)}
                  routeFull={routeFull}
                  onRouteToggle={toggle}
                />
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Mobile list/map toggle */}
      <button
        type="button"
        onClick={toggleMobileView}
        className="fixed bottom-[max(1.25rem,env(safe-area-inset-bottom))] left-1/2 z-30 flex h-12 -translate-x-1/2 items-center gap-2 rounded-full bg-accent px-5 text-sm font-semibold text-accent-fg shadow-float transition-transform active:scale-95 lg:hidden"
        aria-label={mobileView === "list" ? "Show map" : "Show list"}
      >
        {mobileView === "list" ? (
          <>
            <MapIcon className="size-4" aria-hidden="true" /> Map
          </>
        ) : (
          <>
            <List className="size-4" aria-hidden="true" /> List
          </>
        )}
      </button>

      <DetailSheet place={selectedPlace} near={near} visitPlanned={!!view.visit} onClose={() => setSelectedPlace(null)} />
      <VisitTimePicker open={planner === "visit"} value={view.visit} onClose={() => setPlanner(null)} onSelect={(visit) => {
        setView({ visit });
        setPlanner(null);
        if (mobileView === "map") {
          setActiveId(null);
          setMobileView("list");
        }
        requestAnimationFrame(scrollToResults);
      }} />
      <RoutePlanner open={planner === "route"} stops={stops} onClose={() => setPlanner(null)} onChange={setStops} />
      <CustomerMatchSheet open={planner === "match"} ids={comparisonIds} onClose={() => setPlanner(null)} />
    </>
  );
}
