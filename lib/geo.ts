/**
 * Where the visitor is, and roughly how far things are. Shared by the browser and the server.
 * Nothing here calls a service: travel times are our own estimates from straight-line distance,
 * and the page always marks them as such. Adapted from the `edwin` branch.
 */
import { TOWN_BY_ID } from "@/config/towns";
import { distanceMeters } from "@/lib/distance";
import type { LatLng } from "@/lib/types";

/** Visitors further than this from the middle of Essex County are not offered "near me". */
export const SERVICE_AREA_RADIUS_M = 40_000;

/** The visitor's location travels to the search in this header, never in the web address. */
export const NEAR_HEADER = "x-near";

// Roads are longer than the crow flies; local driving is slow (lights, turns, parking).
const ROAD_FACTOR = 1.3;
const DRIVE_METERS_PER_MIN = 500; // 30 km/h average
const WALK_METERS_PER_MIN = 80; // 4.8 km/h
const WALKABLE_METERS = 1600;

export const inServiceArea = (p: LatLng): boolean => distanceMeters(p, TOWN_BY_ID.essex.center) <= SERVICE_AREA_RADIUS_M;

/** Three decimals is about 100 m: close enough to rank by, too coarse to pinpoint a home. */
export const roundCoord = (p: LatLng): LatLng => ({ lat: Math.round(p.lat * 1000) / 1000, lng: Math.round(p.lng * 1000) / 1000 });

export const nearValue = (p: LatLng): string => `${p.lat},${p.lng}`;

/** "lat,lng" → a point near Essex County, rounded to about 100 m. Anything else means no location. */
export function parseNear(value: string | null): LatLng | null {
  const parts = (value ?? "").split(",");
  if (parts.length !== 2 || parts.some((s) => s.trim() === "")) return null;
  const point = { lat: Number(parts[0]), lng: Number(parts[1]) };
  // A number that isn't one gives a distance that isn't one, which is never inside the area.
  return inServiceArea(point) ? roundCoord(point) : null;
}

export interface Trip {
  /** Estimated distance by road. */
  meters: number;
  driveMinutes: number;
  /** Only for places close enough to walk. */
  walkMinutes: number | null;
}

export function estimateTrip(from: LatLng, to: LatLng): Trip {
  const meters = Math.round(distanceMeters(from, to) * ROAD_FACTOR);
  const minutes = (perMinute: number) => Math.max(1, Math.round(meters / perMinute));
  return {
    meters,
    driveMinutes: minutes(DRIVE_METERS_PER_MIN),
    walkMinutes: meters <= WALKABLE_METERS ? minutes(WALK_METERS_PER_MIN) : null,
  };
}

export function formatMiles(meters: number): string {
  const miles = meters / 1609.344;
  if (miles < 0.1) return "<0.1 mi";
  return `${miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi`;
}

export function formatMinutes(minutes: number): string {
  const m = Math.max(1, Math.round(minutes));
  if (m < 60) return `${m} min`;
  const rest = m % 60;
  return rest ? `${Math.floor(m / 60)} hr ${rest} min` : `${Math.floor(m / 60)} hr`;
}

/** "1.2 mi away · ≈ 4 min drive · ≈ 18 min walk" */
export const tripSummary = (trip: Trip): string =>
  [`${formatMiles(trip.meters)} away`, `≈ ${formatMinutes(trip.driveMinutes)} drive`, trip.walkMinutes === null ? null : `≈ ${formatMinutes(trip.walkMinutes)} walk`]
    .filter(Boolean)
    .join(" · ");
