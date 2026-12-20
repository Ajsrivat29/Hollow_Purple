"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { DEFAULT_FILTERS, DEFAULT_VIEW } from "@/config/search";
import { urlStateFromParams, urlStateToParams } from "@/lib/filters";
import { parseQuery, removeFieldFromQuery, type ParsedField, type ParsedQuery } from "@/lib/parser";
import type { SearchFilters, ViewOptions } from "@/lib/types";

type ChipFilters = Omit<SearchFilters, "keyword">;

interface State {
  q: string;
  keyword: string;
  filters: ChipFilters;
  /** Filters whose current value came from the search text. */
  fromText: ParsedField[];
  view: ViewOptions;
}

const FIELDS: ParsedField[] = ["category", "town", "minRating", "openNow", "priceLevels"];

function parsedValue(parsed: ParsedQuery, field: ParsedField) {
  return parsed[field];
}

/** Apply a parse of the search text onto the chip filters. */
function applyParse(prev: State, q: string): State {
  const parsed = parseQuery(q);
  const filters = { ...prev.filters } as Record<ParsedField, unknown>;
  const fromText: ParsedField[] = [];
  for (const field of FIELDS) {
    const value = parsedValue(parsed, field);
    if (value !== undefined) {
      filters[field] = value;
      fromText.push(field);
    } else if (prev.fromText.includes(field)) {
      // The words that set this filter were deleted from the text → reset it.
      filters[field] = DEFAULT_FILTERS[field];
    }
  }
  return { ...prev, q, keyword: parsed.keyword, filters: filters as unknown as ChipFilters, fromText };
}

function updateFilter<K extends keyof ChipFilters>(prev: State, field: K, value: ChipFilters[K]): State {
  const next = prev.fromText.includes(field) ? applyParse(prev, removeFieldFromQuery(prev.q, field)) : prev;
  return {
    ...next,
    filters: { ...next.filters, [field]: value },
    fromText: next.fromText.filter((f) => f !== field),
  };
}

function initialState(params: URLSearchParams): State {
  const url = urlStateFromParams(params);
  // Chips come from the URL, but anything the text says wins (e.g. a hand-typed ?q=bakery).
  const state = applyParse({ q: "", keyword: "", filters: url.filters, fromText: [], view: url.view }, url.q);
  return state.view.visit && state.filters.openNow ? updateFilter(state, "openNow", false) : state;
}

/**
 * Single source of truth for the search text, chip filters and view options.
 * Typing re-parses the text into chips; changing a chip that came from the text
 * removes those words from the text, so the two never disagree.
 */
export function useDirectoryState(initialParams: URLSearchParams) {
  const [state, setState] = useState<State>(() => initialState(initialParams));

  const setQuery = useCallback((q: string) => {
    setState((prev) => {
      const next = applyParse(prev, q);
      return next.filters.openNow && next.view.visit
        ? { ...next, view: { ...next.view, visit: undefined } }
        : next;
    });
  }, []);

  const setFilter = useCallback(<K extends keyof ChipFilters>(field: K, value: ChipFilters[K]) => {
    setState((prev) => {
      const next = updateFilter(prev, field, value);
      return field === "openNow" && next.filters.openNow && next.view.visit
        ? { ...next, view: { ...next.view, visit: undefined } }
        : next;
    });
  }, []);

  const setView = useCallback((patch: Partial<ViewOptions>) => {
    setState((prev) => {
      const next = patch.visit && prev.filters.openNow ? updateFilter(prev, "openNow", false) : prev;
      return { ...next, view: { ...next.view, ...patch } };
    });
  }, []);

  const resetFilters = useCallback(() => {
    setState({
      q: "",
      keyword: "",
      filters: { ...DEFAULT_FILTERS },
      fromText: [],
      view: { ...DEFAULT_VIEW, sort: DEFAULT_VIEW.sort },
    });
  }, []);

  // Mirror state into the URL so searches are shareable and survive reloads.
  useEffect(() => {
    const qs = urlStateToParams({ q: state.q.trim(), filters: state.filters, view: state.view }).toString();
    const next = `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`;
    if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
      window.history.replaceState(window.history.state, "", next);
    }
  }, [state.q, state.filters, state.view]);

  const searchFilters: SearchFilters = useMemo(
    () => ({ ...state.filters, keyword: state.keyword }),
    [state.filters, state.keyword],
  );

  return {
    q: state.q,
    filters: searchFilters,
    fromText: state.fromText,
    view: state.view,
    setQuery,
    setFilter,
    setView,
    resetFilters,
  };
}
