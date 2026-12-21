import "server-only";

import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";

import { DATA_RETRY_COOLDOWN_MS, DATA_TTL_MS } from "@/config/search";
import localListings from "@/data/local-listings.json";
import { singleton } from "@/lib/server/cache";
import { PlacesApiError } from "@/lib/server/errors";
import { normalizeElements, type OsmElement, type OsmPlace } from "@/lib/server/places/osm-normalize";
import { sanitizeOsmPayload } from "@/lib/server/places/url-clean";

/**
 * Business data from OpenStreetMap via the free public Overpass API.
 *
 * The whole county is downloaded in one request, kept in memory and saved to
 * data/cache/, then refreshed at most once a day. A copy also ships in
 * data/snapshot/, so even a fresh install answers at once: searches don't wait
 * on the public servers, and keep working if they're down.
 * No key, no account, no charges. Data © OpenStreetMap contributors (ODbL).
 */

const DEFAULT_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];
/** Identifies the app to the volunteer-run servers, as their usage policy asks. */
const USER_AGENT = "essex-local-directory/0.1";
const TIMEOUT_MS = 100_000;
/** Guards against saving a truncated download (the county has thousands). */
const MIN_PLACES = 500;

/** south, west, north, east: a box around Essex County, NJ. */
const BBOX = "40.66,-74.40,40.93,-74.09";

const QUERY = `[out:json][timeout:90];
(
  rel["boundary"="administrative"]["admin_level"="6"]["name"="Essex County"](${BBOX});
  rel["boundary"="administrative"]["admin_level"="8"](${BBOX});
);
out geom;
(
  nwr["name"]["shop"](${BBOX});
  nwr["name"]["amenity"~"^(restaurant|fast_food|food_court|pub|cafe|ice_cream|pharmacy|hospital|clinic|doctors|dentist|veterinary|marketplace|car_wash|childcare)$"](${BBOX});
  nwr["name"]["healthcare"](${BBOX});
  nwr["name"]["craft"](${BBOX});
  nwr["name"]["office"~"^(insurance|estate_agent|lawyer|accountant|tax_advisor|travel_agent)$"](${BBOX});
);
out center tags;`;

const CACHE_FILE = path.join(process.cwd(), "data", "cache", "osm-essex.json");
/** The copy that ships with the app, for installs without a download of their own yet. */
const SNAPSHOT_FILE = path.join(process.cwd(), "data", "snapshot", "osm-essex.json.gz");
const unzip = promisify(gunzip);

interface Dataset {
  places: OsmPlace[];
  byId: Map<string, OsmPlace>;
  fetchedAt: number;
  sourceTimestamp: number;
  newPlaces: OsmPlace[];
}

interface State {
  dataset: Dataset | null;
  loading: Promise<Dataset> | null;
  diskChecked: Promise<void> | null;
  failedAt: number;
}

const state = singleton<State>("osm", () => ({
  dataset: null,
  loading: null,
  diskChecked: null,
  failedAt: 0,
}));

function toDataset(json: string, fetchedAt: number): { dataset: Dataset; cleanJson: string } {
  let body: { elements?: OsmElement[]; remark?: string; osm3s?: { timestamp_osm_base?: string } };
  try {
    body = JSON.parse(json);
  } catch {
    throw new Error("invalid Overpass JSON");
  }
  // Overpass reports timeouts as a "remark" on an otherwise successful reply.
  if (body.remark) throw new Error("Overpass reported an incomplete response");
  const changed = sanitizeOsmPayload(body);
  const places = normalizeElements(body.elements ?? [], localListings);
  if (places.length < MIN_PLACES) throw new Error(`only ${places.length} places in reply`);
  const sourceTimestamp = Date.parse(body.osm3s?.timestamp_osm_base ?? "") || 0;
  return {
    dataset: { places, byId: new Map(places.map((p) => [p.id, p])), fetchedAt, sourceTimestamp, newPlaces: [] },
    cleanJson: changed ? JSON.stringify(body) : json,
  };
}

async function readDiskCache(): Promise<Dataset | null> {
  try {
    const { mtimeMs } = await stat(CACHE_FILE);
    return toDataset(await readFile(CACHE_FILE, "utf8"), mtimeMs).dataset;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      console.warn("[places] ignoring unreadable data cache:", (err as Error).name);
    }
    return null;
  }
}

/** Dated as old as possible, so a live download replaces it as soon as one succeeds. */
async function readSnapshot(): Promise<Dataset | null> {
  try {
    const json = (await unzip(await readFile(SNAPSHOT_FILE))).toString("utf8");
    return toDataset(json, 0).dataset;
  } catch (err) {
    console.warn("[places] couldn't read the bundled map data:", (err as Error).name);
    return null;
  }
}

async function readLocalData(): Promise<void> {
  const [cached, bundled] = await Promise.all([readDiskCache(), readSnapshot()]);
  // Cache modification time measures how recently we downloaded it, not how fresh the map is.
  state.dataset = cached && (!bundled || cached.sourceTimestamp >= bundled.sourceTimestamp) ? cached : bundled;
  if (state.dataset && state.dataset === bundled) {
    console.log("[places] showing the bundled map data while a newer copy downloads");
  }
}

async function writeDiskCache(json: string): Promise<void> {
  try {
    await mkdir(path.dirname(CACHE_FILE), { recursive: true });
    await writeFile(`${CACHE_FILE}.tmp`, json);
    await rename(`${CACHE_FILE}.tmp`, CACHE_FILE);
  } catch (err) {
    // Read-only hosting: the in-memory copy still works.
    console.warn("[places] couldn't save the data cache:", (err as Error).message);
  }
}

/** Tries each server in turn, one request at a time. */
async function download(): Promise<Dataset> {
  const custom = process.env.OVERPASS_URL?.trim();
  const failures: string[] = [];
  for (const url of custom ? [custom] : DEFAULT_ENDPOINTS) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "User-Agent": USER_AGENT, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ data: QUERY }),
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.text();
      const { dataset, cleanJson } = toDataset(json, Date.now());
      const previous = state.dataset;
      if (previous && dataset.sourceTimestamp < previous.sourceTimestamp) {
        throw new Error("mirror returned older map data than the directory already has");
      }
      if (previous) dataset.newPlaces = dataset.places.filter((place) => !previous.byId.has(place.id));
      await writeDiskCache(cleanJson);
      console.log(`[places] downloaded ${dataset.places.length} places from ${new URL(url).host}`);
      return dataset;
    } catch (err) {
      const reason = `${new URL(url).host}: ${(err as Error).message}`;
      console.warn(`[places] data download failed (${reason})`);
      failures.push(reason);
    }
  }
  throw new PlacesApiError(
    "UPSTREAM_ERROR",
    "The free map data servers are busy right now. Please try again in a minute.",
    503,
    failures.join("; "),
  );
}

/** Starts a download, or joins the one already running. */
function refresh(): Promise<Dataset> {
  if (state.loading) return state.loading;
  if (Date.now() - state.failedAt < DATA_RETRY_COOLDOWN_MS) {
    return Promise.reject(
      new PlacesApiError(
        "UPSTREAM_ERROR",
        "The free map data servers are busy right now. Please try again in a minute.",
        503,
      ),
    );
  }
  state.loading = download()
    .then((dataset) => (state.dataset = dataset))
    .catch((err) => {
      state.failedAt = Date.now();
      throw err;
    })
    .finally(() => {
      state.loading = null;
    });
  return state.loading;
}

export async function getLocalDataset(): Promise<Dataset | null> {
  if (!state.dataset) await (state.diskChecked ??= readLocalData());
  return state.dataset;
}

export async function getDataset(waitForRefresh = false): Promise<Dataset> {
  await getLocalDataset();
  if (!state.dataset) return refresh();
  // Serve what we have; update an old copy in the background.
  if (Date.now() - state.dataset.fetchedAt > DATA_TTL_MS) {
    const pending = refresh().catch(() => {});
    if (waitForRefresh) await pending;
  }
  return state.dataset;
}
