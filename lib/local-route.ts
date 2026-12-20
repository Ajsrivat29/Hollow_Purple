import { distanceMeters } from "@/lib/distance";
import type { PlaceSummary } from "@/lib/types";

export const MAX_ROUTE_STOPS = 4;
export type RouteStop = Pick<PlaceSummary, "id" | "name" | "address" | "location" | "typeLabel">;

export function routeStop(place: PlaceSummary): RouteStop {
  return { id: place.id, name: place.name, address: place.address, location: place.location, typeLabel: place.typeLabel };
}

/** Minimize straight-line distance while keeping the chosen first stop. */
export function shorterRoute(stops: readonly RouteStop[]): RouteStop[] {
  if (stops.length < 3) return [...stops];
  const [first, ...remaining] = stops;
  let shortest = Infinity;
  let best = [...stops];
  function visit(path: RouteStop[], options: RouteStop[], length: number) {
    if (!options.length) {
      if (length < shortest) {
        shortest = length;
        best = path;
      }
      return;
    }
    const end = path[path.length - 1].location;
    for (const [index, next] of options.entries()) {
      visit([...path, next], options.filter((_, i) => i !== index), length + distanceMeters(end, next.location));
    }
  }
  visit([first], remaining, 0);
  return best;
}

export function routeDirections(stops: readonly RouteStop[], mode: "walking" | "driving"): string | null {
  if (!stops.length) return null;
  const coordinate = ({ location }: RouteStop) => `${location.lat},${location.lng}`;
  const params = new URLSearchParams({ api: "1", travelmode: mode, destination: coordinate(stops[stops.length - 1]) });
  if (stops.length > 1) params.set("origin", coordinate(stops[0]));
  if (stops.length > 2) params.set("waypoints", stops.slice(1, -1).map(coordinate).join("|"));
  return `https://www.google.com/maps/dir/?${params}`;
}
