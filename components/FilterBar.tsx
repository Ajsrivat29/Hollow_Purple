"use client";

import { CalendarClock, Clock, LocateFixed, MapPin, Tag } from "lucide-react";

import { CategoryIcon, Chip, cn, SelectPill, Spinner } from "@/components/ui";
import { CATEGORIES } from "@/config/categories";
import { PRICE_OPTIONS, RATING_OPTIONS } from "@/config/search";
import { TOWNS } from "@/config/towns";
import { locationMessage, type LocationStatus } from "@/hooks/useUserLocation";
import type { CategoryId, MinRating, PriceLevel, SearchFilters, TownId, ViewOptions } from "@/lib/types";
import { visitTimeLabel } from "@/lib/visit-time";

interface Props {
  filters: SearchFilters;
  view: ViewOptions;
  /** False for the free listings, which have no ratings or prices. */
  hasRatings: boolean;
  location: LocationStatus;
  onNearMe: () => void;
  onFilter: <K extends Exclude<keyof SearchFilters, "keyword">>(field: K, value: SearchFilters[K]) => void;
  onView: (patch: Partial<ViewOptions>) => void;
  onPlanVisit: () => void;
}

function Divider() {
  return <span className="mx-1 h-5 w-px shrink-0 bg-line" aria-hidden="true" />;
}

export function FilterBar({ filters, view, hasRatings, location, onNearMe, onFilter, onView, onPlanVisit }: Props) {
  const locationProblem = locationMessage(location);
  const togglePrice = (level: PriceLevel) => {
    const next = filters.priceLevels.includes(level)
      ? filters.priceLevels.filter((l) => l !== level)
      : [...filters.priceLevels, level].sort();
    onFilter("priceLevels", next);
  };

  const townSelect = (
    <SelectPill
      label="Town"
      value={filters.town}
      highlighted={filters.town !== "essex"}
      icon={<MapPin className="size-3.5" aria-hidden="true" />}
      onChange={(e) => onFilter("town", e.target.value as TownId)}
      className="min-w-0 [&_select]:w-full [&_select]:truncate"
    >
      {TOWNS.map((town) => <option key={town.id} value={town.id}>{town.label}</option>)}
    </SelectPill>
  );

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2 lg:hidden">
        <SelectPill
          label="Category"
          value={filters.category}
          highlighted={filters.category !== "all"}
          icon={<CategoryIcon category={filters.category} className="size-3.5" />}
          onChange={(e) => onFilter("category", e.target.value as CategoryId)}
          className="min-w-0 [&_select]:w-full [&_select]:truncate"
        >
          {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.id === "all" ? "All categories" : c.label}</option>)}
        </SelectPill>
        {townSelect}
      </div>
      <div
        role="group"
        aria-label="Category"
        className="hidden flex-wrap gap-1.5 py-1.5 lg:flex"
      >
        {CATEGORIES.map((c) => (
          <Chip
            key={c.id}
            active={filters.category === c.id}
            onClick={() => onFilter("category", c.id as CategoryId)}
            icon={<CategoryIcon category={c.id} className="size-4" />}
            className="px-2.5!"
          >
            {c.label}
          </Chip>
        ))}
      </div>

      <div className={cn(
        "flex items-center gap-2 py-0.5",
        hasRatings ? "no-scrollbar -mx-4 overflow-x-auto px-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8" : "flex-wrap",
      )} role="group" aria-label="Availability and location">
        <div className="hidden shrink-0 lg:block">{townSelect}</div>

        {hasRatings && <Divider />}

        {hasRatings && (
          <div role="group" aria-label="Minimum rating" className="flex shrink-0 rounded-full border border-line bg-surface p-0.5">
            {RATING_OPTIONS.map((o) => {
              const active = filters.minRating === o.value;
              return (
                <button
                  key={o.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onFilter("minRating", o.value as MinRating)}
                  className={cn(
                    "h-8 rounded-full px-3 text-[13px] font-medium whitespace-nowrap transition-colors duration-200",
                    active ? "bg-fg text-bg" : "text-muted hover:text-fg",
                  )}
                >
                  {o.value ? `★ ${o.label}` : "Any rating"}
                </button>
              );
            })}
          </div>
        )}

        <Chip
          active={location === "on"}
          onClick={onNearMe}
          aria-busy={location === "locating"}
          title="Sort by distance and see whether places will be open when you arrive"
          icon={location === "locating" ? <Spinner className="size-3.5" /> : <LocateFixed className="size-3.5" aria-hidden="true" />}
        >
          {location === "locating" ? "Locating…" : "Near me"}
        </Chip>
        <Chip
          active={filters.openNow}
          onClick={() => onFilter("openNow", !filters.openNow)}
          icon={<Clock className="size-3.5" aria-hidden="true" />}
        >
          Open now
        </Chip>
        <Chip active={!!view.visit} aria-haspopup="dialog" onClick={onPlanVisit} icon={<CalendarClock className="size-3.5" aria-hidden="true" />}>
          {visitTimeLabel(view.visit) ?? "Plan a visit"}
        </Chip>

        {hasRatings && (
          <div role="group" aria-label="Price level" className="flex shrink-0 rounded-full border border-line bg-surface p-0.5">
            {PRICE_OPTIONS.map((o) => {
              const active = filters.priceLevels.includes(o.value);
              return (
                <button
                  key={o.value}
                  type="button"
                  aria-pressed={active}
                  aria-label={o.name}
                  title={o.name}
                  onClick={() => togglePrice(o.value)}
                  className={cn(
                    "h-8 min-w-10 rounded-full px-2.5 text-[13px] font-medium tracking-tight transition-colors duration-200",
                    active ? "bg-fg text-bg" : "text-muted hover:text-fg",
                  )}
                >
                  {o.label}
                </button>
              );
            })}
          </div>
        )}

        {hasRatings && <Divider />}

        <Chip
          active={view.hasOffers}
          onClick={() => onView({ hasOffers: !view.hasOffers })}
          icon={<Tag className="size-3.5" aria-hidden="true" />}
        >
          Has offers
        </Chip>
      </div>
      {locationProblem && <p role="status" className="px-1 text-[13px] text-muted">{locationProblem}</p>}
    </div>
  );
}
