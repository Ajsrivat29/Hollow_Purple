"use client";

import { createContext, useCallback, useContext, useEffect, useEffectEvent, useMemo, useState, type ReactNode } from "react";

import { describeError, signedOut } from "@/components/account/api";
import { analyticsApi, rangeParams } from "@/components/analytics/api";
import type { InsightsState } from "@/components/analytics/sections";
import { SiteApiError, sitesApi } from "@/components/builder/api";
import { assistApi } from "@/components/assist/api";
import { radarApi } from "@/components/radar/api";
import { themesApi } from "@/components/themes/api";
import type { AccountBusiness, AccountView } from "@/lib/account/api";
import type { AssistFeature, AssistState } from "@/lib/assist/types";
import type { InsightsView, RangeQuery } from "@/lib/analytics/types";
import type { RadarBoard } from "@/lib/radar/types";
import type { ThemesState } from "@/lib/themes/types";

interface Store {
  account: AccountView;
  /** The one business this session is working on, as the server decided it. */
  business: AccountBusiness;
  setAccount: (account: AccountView) => void;
  onSignedOut: () => void;
  /** Ask the server again who is signed in, after something suggests it changed. */
  recheck: () => void;
  /** The dates shown on Analytics and Customers. */
  range: RangeQuery;
  setRange: (range: RangeQuery) => void;
  /** Bumped when something changes, so whatever is on screen loads again. */
  stamp: number;
  cache: Readonly<Record<string, unknown>>;
  put: (key: string, value: unknown) => void;
  drop: (key: string) => void;
  /** Something the numbers depend on changed. `ideas` also asks for fresh recommendations. */
  changed: (options?: { ideas?: boolean }) => void;
}

const Context = createContext<Store | null>(null);

/** Whether there is a signed-in owner's business to show yet. */
export const useStoreReady = () => useContext(Context) !== null;

export function useStore(): Store {
  const store = useContext(Context);
  if (!store) throw new Error("useStore needs the dashboard around it");
  return store;
}

/**
 * What the tabs share. It holds one business's data: the dashboard throws it away
 * when the business or the signed-in person changes, and when you leave.
 */
export function DashboardStore({
  account,
  setAccount,
  onSignedOut,
  recheck,
  children,
}: { account: AccountView; children: ReactNode } & Pick<Store, "setAccount" | "onSignedOut" | "recheck">) {
  const [cache, setCache] = useState<Record<string, unknown>>({});
  const [stamp, setStamp] = useState(0);
  const [range, setRange] = useState<RangeQuery>({ range: "30d" });

  const put = useCallback((key: string, value: unknown) => setCache((old) => ({ ...old, [key]: value })), []);
  const drop = useCallback(
    (key: string) =>
      setCache((old) => {
        const next = { ...old };
        delete next[key];
        return next;
      }),
    [],
  );
  const changed = useCallback(
    ({ ideas = false }: { ideas?: boolean } = {}) => {
      if (ideas) drop("insights");
      setStamp((s) => s + 1);
      recheck();
    },
    [drop, recheck],
  );

  const value = useMemo<Store>(
    () => ({ account, business: account.businesses[0], setAccount, onSignedOut, recheck, range, setRange, stamp, cache, put, drop, changed }),
    [account, setAccount, onSignedOut, recheck, range, stamp, cache, put, drop, changed],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export interface Resource<T> {
  data: T | null;
  error: string | null;
  retry: () => void;
  set: (value: T) => void;
}

/**
 * Something loaded from the server. What was loaded before shows at once while a
 * fresh copy comes in; `once` keeps the first copy until something changes.
 */
function useResource<T>(key: string, load: (signal: AbortSignal) => Promise<T>, once = false): Resource<T> {
  const { cache, stamp, put, drop, onSignedOut, recheck } = useStore();
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const read = useEffectEvent(load);
  const held = useEffectEvent(() => once && key in cache);

  useEffect(() => {
    if (held()) return;
    const controller = new AbortController();
    read(controller.signal).then(
      (value) => {
        if (controller.signal.aborted) return;
        put(key, value);
        setFailure(null);
      },
      (err: Error) => {
        if (controller.signal.aborted || err.name === "AbortError") return;
        if (signedOut(err)) return onSignedOut();
        if (err instanceof SiteApiError && (err.status === 404 || err.code === "CHOOSE_BUSINESS")) recheck();
        setFailure({ key, message: describeError(err) });
      },
    );
    return () => controller.abort();
  }, [key, stamp, attempt, put, onSignedOut, recheck]);

  const retry = useCallback(() => {
    setFailure(null);
    if (once) drop(key);
    setAttempt((a) => a + 1);
  }, [once, drop, key]);
  const set = useCallback((value: T) => put(key, value), [put, key]);

  return { data: key in cache ? (cache[key] as T) : null, error: failure?.key === key ? failure.message : null, retry, set };
}

export function useDashboard(query: RangeQuery) {
  return useResource(`dashboard:${rangeParams(query)}`, (signal) => analyticsApi.dashboard(query, signal).then((r) => r.dashboard));
}

/** The numbers for the chosen dates. The last dates' numbers stay up, marked as refreshing, while new ones load. */
export function useRangedDashboard() {
  const { range } = useStore();
  const resource = useDashboard(range);
  const [shown, setShown] = useState(resource.data);
  if (resource.data && resource.data !== shown) setShown(resource.data);
  return { ...resource, data: resource.data ?? shown, refreshing: !resource.data && Boolean(shown) && !resource.error };
}

/** Recommendations and summaries. Asked for once, since writing them can use AI, and again only when the data changes. */
export function useInsights() {
  const resource = useResource<InsightsView>("insights", (signal) => analyticsApi.insights(signal).then((r) => r.insights), true);
  const insights: InsightsState = { view: resource.data, error: resource.error };
  return { insights, retry: resource.retry, set: resource.set };
}

export interface LoadedBoard {
  board: RadarBoard;
  at: number;
}

export function useRadar() {
  const resource = useResource<LoadedBoard>("radar", (signal) => radarApi.board(signal).then(({ board }) => ({ board, at: Date.now() })));
  const { set } = resource;
  const setBoard = useCallback((board: RadarBoard) => set({ board, at: Date.now() }), [set]);
  return { ...resource, setBoard };
}

export function useSite() {
  const { business } = useStore();
  return useResource(`site:${business.businessId}`, (signal) => sitesApi.state(business.businessId, signal));
}

/** One owner assistant's state: whether it can run, and its last result. Reading it never calls a model. */
export function useAssist<F extends AssistFeature>(feature: F, promotionId?: string) {
  return useResource<AssistState<F>>(`assist:${feature}:${promotionId ?? ""}`, (signal) => assistApi.state(feature, promotionId, signal).then((r) => r.state));
}

/** What customers keep saying. Reading it never calls a model; useThemes starts the reading when there is something new. */
export function useThemesResource() {
  return useResource<ThemesState>("themes", (signal) => themesApi.state(signal).then((r) => r.state));
}
