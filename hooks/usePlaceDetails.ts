"use client";

import { useEffect, useState } from "react";

import type { ApiErrorBody, PlaceDetails, PlaceResponse } from "@/lib/types";

const REFRESH_MS = 2 * 60_000;

interface DetailsState {
  id: string;
  place?: PlaceDetails;
  error?: ApiErrorBody["error"];
}

/** Loads live Place Details for the open sheet. Nothing is persisted. */
export function usePlaceDetails(placeId: string | null) {
  const [state, setState] = useState<DetailsState | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!placeId) return;
    const id = placeId;
    const ctrl = new AbortController();
    let pending = false;
    async function load(refresh = false) {
      if (pending) return;
      pending = true;
      try {
        // Only opening the sheet counts as a view; the timed refresh doesn't.
        const res = await fetch(`/api/place/${encodeURIComponent(id)}${refresh ? "" : "?view=1"}`, { signal: ctrl.signal });
        const body = await res.json().catch(() => null);
        if (ctrl.signal.aborted) return;
        if (!res.ok || !body?.place) {
          if (!refresh) setState({
            id,
            error: (body as ApiErrorBody | null)?.error ?? { code: "UPSTREAM_ERROR", message: "Couldn't load details." },
          });
          return;
        }
        setState({ id, place: (body as PlaceResponse).place });
      } catch {
        if (!refresh && !ctrl.signal.aborted) {
          setState({ id, error: { code: "NETWORK_ERROR", message: "Couldn't load details." } });
        }
      } finally {
        pending = false;
      }
    }
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load(true);
    }, REFRESH_MS);
    return () => {
      clearInterval(timer);
      ctrl.abort();
    };
  }, [placeId, attempt]);

  const current = state && state.id === placeId ? state : null;
  return {
    details: current?.place ?? null,
    error: current?.error ?? null,
    loading: !!placeId && !current,
    retry() {
      setState(null);
      setAttempt((value) => value + 1);
    },
  };
}
