import type { LatLng } from "./util.mts";

/** One straight edge of a boundary: [lng1, lat1, lng2, lat2]. */
type Segment = [number, number, number, number];

export interface Area {
  name: string;
  segments: Segment[];
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

export interface OsmGeometryPoint {
  lat: number;
  lon: number;
}

export function makeArea(name: string, lines: OsmGeometryPoint[][]): Area {
  const area: Area = { name, segments: [], minLat: 90, maxLat: -90, minLng: 180, maxLng: -180 };
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      area.segments.push([line[i - 1].lon, line[i - 1].lat, line[i].lon, line[i].lat]);
    }
    for (const p of line) {
      area.minLat = Math.min(area.minLat, p.lat);
      area.maxLat = Math.max(area.maxLat, p.lat);
      area.minLng = Math.min(area.minLng, p.lon);
      area.maxLng = Math.max(area.maxLng, p.lon);
    }
  }
  return area;
}

/**
 * Even-odd ray casting. It only counts edges crossed, so a boundary's pieces
 * can arrive in any order and holes (enclaves) work without extra handling.
 */
export function inArea(p: LatLng, area: Area): boolean {
  if (p.lat < area.minLat || p.lat > area.maxLat || p.lng < area.minLng || p.lng > area.maxLng) return false;
  let inside = false;
  for (const [x1, y1, x2, y2] of area.segments) {
    if (y1 > p.lat === y2 > p.lat) continue;
    if (p.lng < x1 + ((p.lat - y1) / (y2 - y1)) * (x2 - x1)) inside = !inside;
  }
  return inside;
}

/** Rough size, used to prefer the smaller of two overlapping areas. */
export const areaSize = (a: Area) => (a.maxLat - a.minLat) * (a.maxLng - a.minLng);
