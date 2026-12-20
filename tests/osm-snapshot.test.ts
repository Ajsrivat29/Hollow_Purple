import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { OsmElement } from "@/lib/server/places/osm-normalize";

vi.mock("server-only", () => ({}));

const SNAPSHOT = path.join(process.cwd(), "data", "snapshot", "osm-essex.json.gz");

/** A copy of the app as someone gets it from GitHub: the bundled data, nothing downloaded. */
function freshInstall(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "essex-fresh-"));
  mkdirSync(path.join(dir, "data", "snapshot"), { recursive: true });
  copyFileSync(SNAPSHOT, path.join(dir, "data", "snapshot", "osm-essex.json.gz"));
  return dir;
}

describe("bundled map data", () => {
  let dir: string;

  beforeEach(() => {
    dir = freshInstall();
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.resetModules();
    // The loaded data is shared across reloads, so start each test without it.
    delete (globalThis as Record<string, unknown>).__essexLocal_osm;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    rmSync(dir, { recursive: true, force: true });
  });

  it("is a complete download", () => {
    const body = JSON.parse(gunzipSync(readFileSync(SNAPSHOT)).toString("utf8")) as {
      elements: OsmElement[];
      remark?: string;
    };
    expect(body.remark).toBeUndefined();
    expect(body.elements.length).toBeGreaterThan(2000);
  });

  it("answers a fresh install without waiting for the public servers", async () => {
    // A server that never replies: anything that waited on it would time out.
    const fetch = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetch);
    const { getDataset } = await import("@/lib/server/places/osm");

    const { places } = await getDataset();

    expect(places.length).toBeGreaterThan(2000);
    for (const town of ["livingston", "millburn"] as const) {
      expect(places.filter((p) => p.towns.includes(town)).length).toBeGreaterThan(50);
    }
    // A newer copy is still requested in the background.
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("keeps working when every data server is down", async () => {
    const fetch = vi.fn(() => Promise.reject(new Error("offline")));
    vi.stubGlobal("fetch", fetch);
    const { getDataset } = await import("@/lib/server/places/osm");

    await getDataset();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));

    expect((await getDataset()).places.length).toBeGreaterThan(2000);
  });

  it("keeps the bundled listings when a cache and mirror contain older map data", async () => {
    const older = JSON.parse(gunzipSync(readFileSync(SNAPSHOT)).toString("utf8"));
    older.osm3s.timestamp_osm_base = "2026-06-01T08:52:28Z";
    older.elements = older.elements.filter((place: OsmElement) => place.id !== 14088568044);
    const cache = path.join(dir, "data", "cache");
    mkdirSync(cache);
    writeFileSync(path.join(cache, "osm-essex.json"), JSON.stringify(older));
    const request = vi.fn(async () => Response.json(older));
    vi.stubGlobal("fetch", request);
    const { getDataset } = await import("@/lib/server/places/osm");
    const dataset = await getDataset(true);
    expect(request).toHaveBeenCalled();
    expect(dataset.byId.has("osm-node-14088568044")).toBe(true);
    expect(dataset.byId.has("local-sweet-kneads-livingston")).toBe(true);
    expect(dataset.sourceTimestamp).toBeGreaterThan(Date.parse(older.osm3s.timestamp_osm_base));
  });
});
