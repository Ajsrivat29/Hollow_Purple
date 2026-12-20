"use client";

import { useSyncExternalStore } from "react";

import { MAX_ROUTE_STOPS, routeStop, type RouteStop } from "@/lib/local-route";
import type { PlaceSummary } from "@/lib/types";

const key = "essex-local-route-v1";
const empty: RouteStop[] = [];
let current = empty;
let serialized: string | null = null;

function valid(value: unknown): value is RouteStop {
  if (!value || typeof value !== "object") return false;
  const stop = value as Partial<RouteStop>;
  const point = stop.location;
  return typeof stop.id === "string" && typeof stop.name === "string" && typeof stop.address === "string" &&
    (stop.typeLabel === null || typeof stop.typeLabel === "string") && !!point &&
    Number.isFinite(point.lat) && Math.abs(point.lat) <= 90 && Number.isFinite(point.lng) && Math.abs(point.lng) <= 180;
}

function read(): RouteStop[] {
  try {
    const stored = window.localStorage.getItem(key);
    if (stored !== serialized) {
      serialized = stored;
      const parsed: unknown = stored ? JSON.parse(stored) : [];
      const stops = Array.isArray(parsed) ? parsed.filter(valid) : [];
      current = [...new Map(stops.map((stop) => [stop.id, stop])).values()].slice(0, MAX_ROUTE_STOPS);
    }
  } catch {
    // Keep the current route available when browser storage is disabled.
  }
  return current;
}

function subscribe(update: () => void) {
  window.addEventListener(key, update);
  window.addEventListener("storage", update);
  return () => {
    window.removeEventListener(key, update);
    window.removeEventListener("storage", update);
  };
}

function save(next: RouteStop[]) {
  current = next;
  try {
    const data = JSON.stringify(next);
    window.localStorage.setItem(key, data);
    serialized = data;
  } catch {
    // This route still works for the current session.
  }
  window.dispatchEvent(new Event(key));
}

function toggle(place: PlaceSummary) {
  const stops = read();
  if (stops.some(({ id }) => id === place.id)) save(stops.filter(({ id }) => id !== place.id));
  else if (stops.length < MAX_ROUTE_STOPS) save([...stops, routeStop(place)]);
}

export function useLocalRoute() {
  const stops = useSyncExternalStore(subscribe, read, () => empty);
  return { stops, toggle, setStops: save };
}
