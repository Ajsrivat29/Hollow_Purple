import { describe, expect, it } from "vitest";

import { queryFromParams, queryToParams, urlStateFromParams, urlStateToParams } from "@/lib/filters";
import { routeDirections, shorterRoute, type RouteStop } from "@/lib/local-route";
import { openDuringVisit, parseOpeningHours } from "@/lib/opening-hours";
import { parseVisitTime, visitTimeLabel } from "@/lib/visit-time";

describe("visit-time filter", () => {
  it("checks overnight hours across the Sunday-to-Monday boundary", () => {
    const hours = parseOpeningHours("Su 22:00-02:00");
    expect(openDuringVisit(hours, { day: 0, minutes: 90 })).toBe(true);
    expect(openDuringVisit(hours, { day: 0, minutes: 120 })).toBe(false);
    expect(openDuringVisit(null, { day: 0, minutes: 90 })).toBe(false);
  });

  it("keeps a valid weekday and time in both directory and API URLs", () => {
    const params = new URLSearchParams({ visit: "5-13:30" });
    expect(queryToParams(queryFromParams(params)).get("visit")).toBe("5-13:30");
    expect(urlStateToParams(urlStateFromParams(params)).get("visit")).toBe("5-13:30");
    expect(visitTimeLabel("5-13:30")).toBe("Saturday at 1:30 PM");
    expect(parseVisitTime("7-13:30")).toBeNull();
    expect(queryFromParams(new URLSearchParams({ visit: "2-24:03" })).visit).toBeUndefined();
  });
});

describe("local route", () => {
  function stop(id: string, lat: number): RouteStop {
    return { id, name: id, location: { lat, lng: -74 }, address: "Main Street", typeLabel: null };
  }

  it("keeps the first stop and reduces backtracking across the remaining stops", () => {
    const original = [stop("first", 40.7), stop("last", 40.73), stop("near", 40.71), stop("middle", 40.72)];
    const route = shorterRoute(original);
    expect(route.map(({ id }) => id)).toEqual(["first", "near", "middle", "last"]);
    expect(original[1].id).toBe("last");
    const url = new URL(routeDirections(route, "walking")!);
    expect(url.searchParams.get("origin")).toBe("40.7,-74");
    expect(url.searchParams.get("waypoints")).toBe("40.71,-74|40.72,-74");
    expect(url.searchParams.get("destination")).toBe("40.73,-74");
    expect(url.searchParams.get("travelmode")).toBe("walking");
  });
});
