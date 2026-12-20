"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { describeError, signedOut } from "@/components/account/api";
import { useStore, useThemesResource } from "@/components/dashboard/store";
import { themesApi } from "./api";

/**
 * What customers keep saying, ready to show. There is nothing to set up: when
 * the server says there are reviews waiting to be read, that starts by itself,
 * once. A run that fails isn't repeated until the owner presses Try again.
 */
export function useThemes() {
  const resource = useThemesResource();
  const { onSignedOut } = useStore();
  const { set, retry: reload } = resource;
  const [busy, setBusy] = useState(false);
  const [settled, setSettled] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const started = useRef(false);
  const auto = resource.data?.auto ?? false;

  const send = useCallback(
    () =>
      themesApi.refresh().then(
        ({ state }) => {
          set(state);
          setBusy(false);
          setSettled(true);
        },
        (err: Error) => {
          if (signedOut(err)) return onSignedOut();
          setFailure(describeError(err));
          setBusy(false);
          setSettled(true);
          // Batches that did get read are kept, so show those.
          reload();
        },
      ),
    [set, reload, onSignedOut],
  );

  useEffect(() => {
    if (!auto || started.current) return;
    started.current = true;
    void send();
  }, [auto, send]);

  const refresh = () => {
    setFailure(null);
    setBusy(true);
    started.current = true;
    void send();
  };

  const working = busy || (auto && !settled);
  return {
    state: resource.data,
    loadError: resource.data ? null : resource.error,
    reload,
    refresh,
    working,
    error: working ? null : (failure ?? resource.data?.error ?? null),
  };
}

export type Themes = ReturnType<typeof useThemes>;

export const updated = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const basedOn = (n: number, iso: string) => `Based on ${n} ${n === 1 ? "review" : "reviews"}, last updated ${updated(iso)}`;
export const NOT_ENOUGH = "Not enough reviews yet";
