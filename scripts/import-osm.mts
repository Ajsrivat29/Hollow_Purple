/**
 * Stage 1a: download raw Essex County data from OpenStreetMap (Overpass API).
 *
 *   npm run data:import              download anything missing or older than 7 days
 *   npm run data:import -- --force   download everything again
 *
 * The county is split into several smaller queries (one per tag family) so the
 * public servers are less likely to time out. Each reply is saved untouched in
 * data/raw/osm/<group>.json; `npm run data:build` turns them into the dataset.
 *
 * Be kind to the volunteer-run servers: requests run one at a time with a pause
 * between them, and fresh files are never downloaded again without --force.
 * Data © OpenStreetMap contributors (ODbL).
 */
import { mkdir, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import { sanitizeOsmPayload } from "../lib/server/places/url-clean.ts";
import { sleep } from "./lib/util.mts";

const RAW_DIR = path.join(process.cwd(), "data", "raw", "osm");
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const USER_AGENT = "essex-local-directory/0.2 (community project; data pipeline)";
const ENDPOINTS = (process.env.OVERPASS_URL?.trim()
  ? [process.env.OVERPASS_URL.trim()]
  : [
      "https://overpass-api.de/api/interpreter",
      "https://overpass.private.coffee/api/interpreter",
      "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    ]);

/** A box comfortably around Essex County: south, west, north, east. */
const BBOX = "40.5,-74.6,41.1,-73.9";

/** Finds Essex County's boundary and turns it into a search area named ".a". */
const COUNTY = `rel["boundary"="administrative"]["admin_level"="6"]["name"="Essex County"](${BBOX});
map_to_area->.a;`;

const inCounty = (filters: string) => `${COUNTY}\nnwr${filters}(area.a);\nout center tags;`;

interface Group {
  file: string;
  query: string;
}

const GROUPS: Group[] = [
  {
    file: "boundaries",
    // County outline plus every municipality, with geometry for point-in-polygon.
    query: `rel["boundary"="administrative"]["admin_level"="6"]["name"="Essex County"](${BBOX})->.c;
(.c; rel["boundary"="administrative"]["admin_level"="8"](${BBOX}););
out geom;`,
  },
  { file: "shops", query: inCounty(`["name"]["shop"]`) },
  {
    file: "food-drink",
    query: inCounty(
      `["name"]["amenity"~"^(restaurant|fast_food|food_court|cafe|ice_cream|pub|bar|nightclub|biergarten)$"]`,
    ),
  },
  {
    file: "health-pets",
    query: inCounty(`["name"]["amenity"~"^(pharmacy|clinic|doctors|dentist|veterinary)$"]`),
  },
  {
    file: "services",
    query: inCounty(
      `["name"]["amenity"~"^(car_wash|childcare|kindergarten|music_school|language_school|driving_school|dancing_school|prep_school|cinema|theatre|arts_centre|marketplace|spa)$"]`,
    ),
  },
  { file: "healthcare", query: inCounty(`["name"]["healthcare"]`) },
  { file: "crafts", query: inCounty(`["name"]["craft"]`) },
  {
    file: "offices",
    query: inCounty(
      `["name"]["office"~"^(lawyer|accountant|tax_advisor|estate_agent|insurance|financial|financial_advisor|architect|employment_agency|notary|travel_agent|therapist|consulting|educational_institution)$"]`,
    ),
  },
  {
    file: "leisure-tourism",
    query: inCounty(
      `["name"]["leisure"~"^(fitness_centre|sports_centre|dance|yoga|bowling_alley|escape_game|amusement_arcade|miniature_golf|ice_rink|spa)$"]`,
    ),
  },
  { file: "tourism", query: inCounty(`["name"]["tourism"~"^(hotel|motel|guest_house|hostel|gallery|museum)$"]`) },
];

async function isFresh(file: string): Promise<boolean> {
  try {
    const { mtimeMs } = await stat(file);
    return Date.now() - mtimeMs < MAX_AGE_MS;
  } catch {
    return false;
  }
}

async function fetchGroup(group: Group): Promise<{ json: string; host: string }> {
  const query = `[out:json][timeout:180];\n${group.query}`;
  const failures: string[] = [];
  for (let round = 0; round < 2; round++) {
    for (const url of ENDPOINTS) {
      const host = new URL(url).host;
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "User-Agent": USER_AGENT, "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ data: query }),
          signal: AbortSignal.timeout(240_000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.text();
        let body: { elements?: { tags?: Record<string, string> }[]; remark?: string };
        try {
          body = JSON.parse(json);
        } catch {
          throw new Error("invalid Overpass JSON");
        }
        // Overpass reports timeouts as a "remark" on an otherwise successful reply.
        if (body.remark) throw new Error("Overpass reported an incomplete response");
        if (!Array.isArray(body.elements)) throw new Error("reply has no elements");
        return { json: sanitizeOsmPayload(body) ? JSON.stringify(body) : json, host };
      } catch (err) {
        failures.push(`${host}: ${(err as Error).message}`);
      }
    }
    await sleep(15_000);
  }
  throw new Error(`all servers failed for "${group.file}":\n  ${failures.join("\n  ")}`);
}

async function main() {
  const force = process.argv.includes("--force");
  await mkdir(RAW_DIR, { recursive: true });
  let downloaded = 0;
  let failed = 0;

  for (const group of GROUPS) {
    const file = path.join(RAW_DIR, `${group.file}.json`);
    if (!force && (await isFresh(file))) {
      console.log(`✓ ${group.file.padEnd(16)} already downloaded (use --force to refresh)`);
      continue;
    }
    if (downloaded > 0) await sleep(6_000);
    const started = Date.now();
    try {
      const { json, host } = await fetchGroup(group);
      await writeFile(`${file}.tmp`, json);
      await rename(`${file}.tmp`, file);
      const count = (JSON.parse(json) as { elements: unknown[] }).elements.length;
      console.log(`✓ ${group.file.padEnd(16)} ${String(count).padStart(6)} elements from ${host} in ${((Date.now() - started) / 1000).toFixed(0)}s`);
      downloaded++;
    } catch (err) {
      failed++;
      console.error(`✗ ${group.file.padEnd(16)} ${(err as Error).message}`);
    }
  }

  const meta = { importedAt: new Date().toISOString(), groups: GROUPS.map((g) => g.file) };
  await writeFile(path.join(RAW_DIR, "_meta.json"), JSON.stringify(meta, null, 2));
  console.log(`\nDone: ${downloaded} downloaded, ${failed} failed.`);
  if (failed > 0) {
    console.error("Run the command again; it only re-downloads the groups that failed.");
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
