"use client";

import { X } from "lucide-react";

import { CATEGORY_BY_ID } from "@/config/categories";
import { DEFAULT_FILTERS, PRICE_OPTIONS } from "@/config/search";
import { TOWN_BY_ID } from "@/config/towns";
import type { ParsedField } from "@/lib/parser";
import type { SearchFilters } from "@/lib/types";

interface Props {
  filters: SearchFilters;
  fromText: ParsedField[];
  onClear: (field: ParsedField) => void;
}

/** Shows what the search bar understood, so users can see and undo each part. */
export function ParsedSummary({ filters, fromText, onClear }: Props) {
  const tokens: { field: ParsedField; label: string }[] = [];
  for (const field of fromText) {
    if (field === "category" && filters.category !== "all") {
      tokens.push({ field, label: CATEGORY_BY_ID[filters.category].label });
    } else if (field === "town") {
      tokens.push({ field, label: TOWN_BY_ID[filters.town].label });
    } else if (field === "minRating" && filters.minRating) {
      tokens.push({ field, label: `${filters.minRating}+ stars` });
    } else if (field === "openNow" && filters.openNow) {
      tokens.push({ field, label: "Open now" });
    } else if (field === "priceLevels" && filters.priceLevels.length) {
      tokens.push({
        field,
        label: filters.priceLevels.map((l) => PRICE_OPTIONS[l - 1].label).join(" / "),
      });
    }
  }

  if (!tokens.length && !filters.keyword) return null;

  return (
    <div
      className="flex animate-fade-in flex-wrap items-center gap-1.5 px-1 text-[13px] text-muted"
      aria-live="polite"
    >
      <span>Understood:</span>
      {filters.keyword && (
        <span className="rounded-full bg-surface-2 px-2.5 py-1 font-medium text-fg">“{filters.keyword}”</span>
      )}
      {tokens.map((t) => (
        <span
          key={t.field}
          className="inline-flex items-center gap-1 rounded-full bg-accent-soft py-1 pr-1 pl-2.5 font-medium text-accent"
        >
          {t.label}
          <button
            type="button"
            onClick={() => onClear(t.field)}
            className="flex size-5 items-center justify-center rounded-full transition-colors hover:bg-accent/15"
            aria-label={`Remove ${t.label}`}
          >
            <X className="size-3" aria-hidden="true" />
          </button>
        </span>
      ))}
    </div>
  );
}

export const FIELD_DEFAULTS: { [K in ParsedField]: SearchFilters[K] } = {
  category: DEFAULT_FILTERS.category,
  town: DEFAULT_FILTERS.town,
  minRating: DEFAULT_FILTERS.minRating,
  openNow: DEFAULT_FILTERS.openNow,
  priceLevels: DEFAULT_FILTERS.priceLevels,
};
