"use client";

import { useCallback, useRef, useState } from "react";

import { inServiceArea, roundCoord } from "@/lib/geo";
import type { LatLng } from "@/lib/types";

export type LocationStatus = "idle" | "locating" | "on" | "denied" | "unavailable" | "outside";

export function locationMessage(status: LocationStatus): string | null {
  switch (status) {
    case "denied":
      return "Location is blocked for this site. Allow it in your browser’s settings to sort by distance.";
    case "unavailable":
      return "We couldn’t find your location. Check that location services are on, then try again.";
    case "outside":
      return "You seem to be far from Essex County, so distances from you wouldn’t be useful here.";
    default:
      return null;
  }
}

/**
 * Where the visitor is, asked for only when they press "Near me". The point is rounded to about 100 m
 * and kept in memory only: never in the page address, local storage or a cookie.
 */
export function useUserLocation() {
  const [state, setState] = useState<{ status: LocationStatus; coords: LatLng | null }>({ status: "idle", coords: null });
  // Each request or clear gets a number, so an answer that arrives after the visitor changed their mind is ignored.
  const ticket = useRef(0);

  const request = useCallback((onFound: () => void) => {
    const mine = ++ticket.current;
    if (!("geolocation" in navigator)) {
      setState({ status: "unavailable", coords: null });
      return;
    }
    setState({ status: "locating", coords: null });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (mine !== ticket.current) return;
        const here = roundCoord({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        if (!inServiceArea(here)) {
          setState({ status: "outside", coords: null });
          return;
        }
        setState({ status: "on", coords: here });
        onFound();
      },
      (err) => {
        if (mine !== ticket.current) return;
        setState({ status: err.code === err.PERMISSION_DENIED ? "denied" : "unavailable", coords: null });
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 5 * 60_000 },
    );
  }, []);

  const clear = useCallback(() => {
    ticket.current++;
    setState({ status: "idle", coords: null });
  }, []);

  return { ...state, request, clear };
}
