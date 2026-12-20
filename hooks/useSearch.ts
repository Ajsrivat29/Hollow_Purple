"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { SEARCH_DEBOUNCE_MS } from "@/config/search";
import { queryToParams } from "@/lib/filters";
import { NEAR_HEADER, nearValue } from "@/lib/geo";
import type { ApiErrorBody, SearchQuery, SearchResponse } from "@/lib/types";

export type SearchError = ApiErrorBody["error"];

interface Entry {
  data: SearchResponse;
  at: number;
}

/** Session-level cache so flipping back to a previous filter set is instant. */
const CLIENT_TTL_MS = 4 * 60 * 1000;
const clientCache = new Map<string, Entry>();

function cacheGet(key: string): SearchResponse | null {
  const e = clientCache.get(key);
  if (!e) return null;
  if (Date.now() - e.at > CLIENT_TTL_MS) {
    clientCache.delete(key);
    return null;
  }
  return e.data;
}

function cacheSet(key: string, data: SearchResponse) {
  clientCache.set(key, { data, at: Date.now() });
  if (clientCache.size > 60) clientCache.delete(clientCache.keys().next().value as string);
}

/** Earlier results with every "set up a website" invitation held back until the server allows it again. */
const heldBack = (data: SearchResponse): SearchResponse => ({
  ...data,
  places: data.places.map((p) => (p.canOfferSiteCreation ? { ...p, canOfferSiteCreation: false } : p)),
});

/** A fresh first page laid over a longer list, keeping the further pages the visitor had loaded. */
function updated(before: SearchResponse, first: SearchResponse): SearchResponse {
  const fresh = new Map(first.places.map((p) => [p.id, p]));
  return { ...before, places: heldBack(before).places.map((p) => fresh.get(p.id) ?? p) };
}

/**
 * What identifies a search on this page: its web address part, plus the visitor's location after a "#"
 * (an encoded query never holds one). The location is then sent as a header, not as part of the address.
 */
function searchKey(query: SearchQuery): string {
  const near = query.sort === "distance" && query.near ? nearValue(query.near) : "";
  return near ? `${queryToParams(query)}#${near}` : queryToParams(query).toString();
}

async function fetchSearch(key: string, signal: AbortSignal, cursor?: string): Promise<SearchResponse> {
  const [params, near] = key.split("#");
  const url = `/api/search?${params}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
  let res: Response;
  try {
    res = await fetch(url, { signal, headers: near ? { [NEAR_HEADER]: near } : {} });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw { code: "NETWORK_ERROR", message: "Check your connection and try again." } satisfies SearchError;
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw ((body as ApiErrorBody | null)?.error ?? {
      code: "UPSTREAM_ERROR",
      message: "Something went wrong while loading businesses.",
    }) satisfies SearchError;
  }
  if (!Array.isArray(body?.places)) {
    throw { code: "UPSTREAM_ERROR", message: "The directory returned an incomplete response. Please try again." } satisfies SearchError;
  }
  return body as SearchResponse;
}

interface Result {
  key: string;
  data?: SearchResponse;
  error?: SearchError;
  /** True once "Show more" added pages. */
  extended?: boolean;
}

interface Pagination {
  key: string;
  loading: boolean;
  error?: SearchError;
}

export function useSearch(query: SearchQuery) {
  const key = searchKey(query);
  const [debouncedKey, setDebouncedKey] = useState(key);
  const [result, setResult] = useState<Result | null>(null);
  const [pagination, setPagination] = useState<Pagination | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const moreRequest = useRef<{ key: string; controller: AbortController } | null>(null);
  if (pagination && pagination.key !== key) setPagination(null);

  // Debounce the request, but skip the wait when the answer is already cached.
  useEffect(() => {
    if (key === debouncedKey) return;
    const delay = cacheGet(key) ? 0 : SEARCH_DEBOUNCE_MS;
    const t = setTimeout(() => setDebouncedKey(key), delay);
    return () => clearTimeout(t);
  }, [key, debouncedKey]);

  useEffect(() => {
    // Cached answers are read straight from the cache during render (see `current`).
    if (cacheGet(debouncedKey)) return;
    const ctrl = new AbortController();
    fetchSearch(debouncedKey, ctrl.signal)
      .then((data) => {
        if (ctrl.signal.aborted) return;
        setResult((before) => {
          const keep = before?.key === debouncedKey && before.extended && before.data;
          const next = keep ? { key: debouncedKey, data: updated(before.data!, data), extended: true } : { key: debouncedKey, data };
          cacheSet(debouncedKey, next.data);
          return next;
        });
      })
      .catch((err) => {
        if (ctrl.signal.aborted) return;
        // A failed refresh leaves the list that is already on screen.
        setResult((before) => (before?.key === debouncedKey && before.data ? before : { key: debouncedKey, error: err as SearchError }));
      });
    return () => ctrl.abort();
  }, [debouncedKey, retryNonce]);

  useEffect(() => () => {
    if (moreRequest.current?.key === key) {
      moreRequest.current.controller.abort();
      moreRequest.current = null;
    }
  }, [key]);

  /** Whether a business may still be invited to set up a website can change at any moment. */
  const refresh = useCallback(() => {
    clientCache.clear();
    setRetryNonce((n) => n + 1);
  }, []);

  // A tab that was away asks again when it comes back. A page Next keeps while you are
  // elsewhere also drops its invitations as it is hidden, so it never returns showing old ones.
  useLayoutEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      setResult((r) => (r?.data ? { ...r, data: heldBack(r.data) } : r));
      refresh();
    };
  }, [refresh]);

  const loadMore = useCallback(async () => {
    const current = cacheGet(key) ?? (result?.key === key ? result.data : undefined);
    if (!current?.nextCursor) return;
    if (moreRequest.current?.key === key) return;
    moreRequest.current?.controller.abort();
    const ctrl = new AbortController();
    moreRequest.current = { key, controller: ctrl };
    setPagination({ key, loading: true });
    try {
      const page = await fetchSearch(key, ctrl.signal, current.nextCursor);
      if (ctrl.signal.aborted) return;
      const seen = new Set(current.places.map((p) => p.id));
      // Free listings count hidden places across all matches; Google counts them per page.
      const perPage = page.source === "google";
      const merged: SearchResponse = {
        ...current,
        places: [...current.places, ...page.places.filter((p) => !seen.has(p.id))],
        nextCursor: page.nextCursor,
        hiddenChains: (perPage ? current.hiddenChains : 0) + page.hiddenChains,
        hiddenNoOffer: (perPage ? current.hiddenNoOffer : 0) + page.hiddenNoOffer,
        partial: current.partial || page.partial,
      };
      cacheSet(key, merged);
      setResult({ key, data: merged, extended: true });
      setPagination(null);
    } catch (err) {
      if (!ctrl.signal.aborted) setPagination({ key, loading: false, error: err as SearchError });
    } finally {
      if (moreRequest.current?.controller === ctrl) moreRequest.current = null;
    }
  }, [key, result]);

  const retry = useCallback(() => {
    moreRequest.current?.controller.abort();
    moreRequest.current = null;
    setPagination(null);
    clientCache.delete(key);
    setResult(null);
    setRetryNonce((n) => n + 1);
  }, [key]);

  // Fresh results for the *current* filters: from state, or straight from cache.
  const cached = cacheGet(key);
  const current = result?.key === key ? result : cached ? { key, data: cached } : null;
  const currentPage = pagination?.key === key ? pagination : null;

  return {
    loading: !current,
    data: current?.data ?? null,
    error: current?.error ?? null,
    loadingMore: currentPage?.loading ?? false,
    paginationError: currentPage?.error ?? null,
    loadMore,
    retry,
  };
}
