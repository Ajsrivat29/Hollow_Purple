/**
 * Stage 1b: turn the raw OpenStreetMap downloads into one normalized dataset.
 *
 *   npm run data:build
 *
 * Reads  data/raw/osm/*.json            (from `npm run data:import`)
 *        data/enrichment/*.json         (optional, from the enrich scripts)
 * Writes data/businesses.json           the dataset the site uses
 *        data/excluded-chains.json      everything the chain blocklist removed
 *        data/build-report.json         counts, for the coverage report
 *
 * Steps: read → categorize → drop chains → assign town by boundary polygon →
 * merge duplicates (name + address + distance) → flag uncertain records.
 */
import { existsSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { categorize, subcategoryLabel, type BusinessCategory } from "../config/business-categories.ts";
import { isChainName } from "../config/chains.ts";
import { MUNICIPALITIES, normalizeMunicipalityName } from "../config/essex-municipalities.ts";
import { areaSize, inArea, makeArea, type Area, type OsmGeometryPoint } from "./lib/geo.mts";
import {
  distanceMeters,
  formatPhone,
  nameSimilarity,
  normalizeAddress,
  normalizeBusinessName,
  safeWebUrl,
} from "./lib/util.mts";
import type { Business, BuildReport } from "./lib/types.mts";

const ROOT = process.cwd();
const RAW_DIR = path.join(ROOT, "data", "raw", "osm");
const ENRICH_DIR = path.join(ROOT, "data", "enrichment");

interface OsmElement {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
  members?: { type: string; role?: string; geometry?: (OsmGeometryPoint | null)[] }[];
}

async function readElements(file: string): Promise<{ elements: OsmElement[]; timestamp: string | null }> {
  const body = JSON.parse(await readFile(path.join(RAW_DIR, file), "utf8")) as {
    elements?: OsmElement[];
    osm3s?: { timestamp_osm_base?: string };
  };
  return { elements: body.elements ?? [], timestamp: body.osm3s?.timestamp_osm_base ?? null };
}

const boundaryArea = (el: OsmElement): Area =>
  makeArea(
    el.tags?.name ?? "",
    (el.members ?? []).map((m) => (m.geometry ?? []).filter((p): p is OsmGeometryPoint => p !== null)),
  );

// ---------------------------------------------------------------- boundaries

interface Boundaries {
  county: Area;
  towns: { slug: string; area: Area }[];
  missing: string[];
}

async function loadBoundaries(): Promise<Boundaries> {
  const { elements } = await readElements("boundaries.json");
  const relations = elements.filter((e) => e.type === "relation" && e.tags?.boundary === "administrative");
  const countyEl = relations.find((e) => e.tags?.admin_level === "6" && e.tags?.name === "Essex County");
  if (!countyEl) throw new Error("Essex County boundary missing from data/raw/osm/boundaries.json");
  const county = boundaryArea(countyEl);

  const towns: Boundaries["towns"] = [];
  const missing: string[] = [];
  for (const m of MUNICIPALITIES) {
    const wanted = new Set(m.osmNames.map(normalizeMunicipalityName));
    const matches = relations.filter((e) => {
      if (e.tags?.admin_level !== "8" || !wanted.has(normalizeMunicipalityName(e.tags?.name ?? ""))) return false;
      // Same name in another county? Keep the one that overlaps Essex County's bounding box.
      const a = boundaryArea(e);
      return a.minLat <= county.maxLat && a.maxLat >= county.minLat && a.minLng <= county.maxLng && a.maxLng >= county.minLng;
    });
    if (matches.length === 0) missing.push(m.name);
    for (const e of matches) towns.push({ slug: m.slug, area: boundaryArea(e) });
  }
  return { county, towns, missing };
}

// ------------------------------------------------------------------ building

const OWN_STAT = { noCoordinates: 0, outsideCounty: 0, publicOperator: 0, uncategorized: 0, duplicateElements: 0, chains: 0 };

type Draft = Business & { _brand: boolean };

function townFor(
  point: { lat: number; lng: number },
  city: string | undefined,
  b: Boundaries,
): { slug: string | null; guessed: boolean } {
  const hits = b.towns.filter((t) => inArea(point, t.area)).sort((x, y) => areaSize(x.area) - areaSize(y.area));
  if (hits.length) return { slug: hits[0].slug, guessed: false };
  const alias = MUNICIPALITIES.find((m) => city && m.cityAliases.some((a) => a.toLowerCase() === city.trim().toLowerCase()));
  if (alias) return { slug: alias.slug, guessed: true };
  // Boundary gap (e.g. a sliver of water or a mapping error): nearest town centre.
  let best: { slug: string; d: number } | null = null;
  for (const m of MUNICIPALITIES) {
    const d = distanceMeters(point, { lat: m.center[0], lng: m.center[1] });
    if (!best || d < best.d) best = { slug: m.slug, d };
  }
  return best && best.d < 6000 ? { slug: best.slug, guessed: true } : { slug: null, guessed: true };
}

function toDraft(el: OsmElement, b: Boundaries, excluded: ExcludedChain[]): Draft | null {
  const tags = el.tags ?? {};
  const name = tags.name?.trim();
  if (!name) return null;
  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;
  if (lat === undefined || lng === undefined) {
    OWN_STAT.noCoordinates++;
    return null;
  }
  const point = { lat, lng };
  if (!inArea(point, b.county)) {
    OWN_STAT.outsideCounty++;
    return null;
  }
  if (["government", "public", "council"].includes(tags["operator:type"] ?? "") || tags.access === "private") {
    OWN_STAT.publicOperator++;
    return null;
  }
  const cat = categorize(tags);
  if (!cat) {
    OWN_STAT.uncategorized++;
    return null;
  }

  const { slug, guessed } = townFor(point, tags["addr:city"], b);
  const chainByName = isChainName(name);
  const chainByWikidata = !!tags["brand:wikidata"];
  if (chainByName || chainByWikidata) {
    OWN_STAT.chains++;
    excluded.push({
      name,
      town: slug,
      category: cat.category,
      reason: chainByName ? "blocklist" : "brand:wikidata",
      osm: `${el.type}/${el.id}`,
    });
    return null;
  }

  const street = [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" ");
  const reasons: string[] = [];
  if (guessed) reasons.push("town-guessed");
  if (cat.vague) reasons.push("vague-category");

  return {
    id: `osm-${el.type}-${el.id}`,
    name,
    category: cat.category,
    subcategory: subcategoryLabel(tags, name),
    address: tags["addr:street"] ? street : null,
    zip: tags["addr:postcode"]?.slice(0, 5) ?? null,
    town: slug,
    lat,
    lng,
    phone: formatPhone(tags.phone ?? tags["contact:phone"]),
    website: safeWebUrl(tags.website ?? tags["contact:website"] ?? tags.url),
    hours: tags.opening_hours?.trim() || null,
    source: "osm",
    sources: ["osm"],
    verified: false,
    needsReview: reasons.length > 0,
    reviewReasons: reasons,
    osmUrl: `https://www.openstreetmap.org/${el.type}/${el.id}`,
    _brand: !!tags.brand,
  };
}

interface ExcludedChain {
  name: string;
  town: string | null;
  category: BusinessCategory;
  reason: string;
  osm: string;
}

// -------------------------------------------------------------- de-duplicate

const completeness = (b: Business) =>
  [b.address, b.zip, b.phone, b.website, b.hours, b.subcategory].filter(Boolean).length;

function mergeInto(winner: Draft, loser: Draft) {
  winner.address ??= loser.address;
  winner.zip ??= loser.zip;
  winner.phone ??= loser.phone;
  winner.website ??= loser.website;
  winner.hours ??= loser.hours;
  winner.subcategory ??= loser.subcategory;
  winner.verified ||= loser.verified;
  winner.sources = [...new Set([...winner.sources, ...loser.sources])];
  winner._brand ||= loser._brand;
  winner.mergedIds = [...(winner.mergedIds ?? []), loser.id, ...(loser.mergedIds ?? [])];
}

const cellKey = (lat: number, lng: number) => `${Math.floor(lat / 0.0012)}:${Math.floor(lng / 0.0016)}`;

function dedupe(drafts: Draft[]): { kept: Draft[]; merged: number } {
  const ordered = [...drafts].sort((a, b) => completeness(b) - completeness(a) || a.id.localeCompare(b.id));
  const grid = new Map<string, Draft[]>();
  const kept: Draft[] = [];
  let merged = 0;

  for (const d of ordered) {
    const normName = normalizeBusinessName(d.name);
    const normAddr = normalizeAddress(d.address);
    const cx = Math.floor(d.lat / 0.0012);
    const cy = Math.floor(d.lng / 0.0016);
    let match: Draft | null = null;
    const nearMiss: Draft[] = [];

    for (let dx = -2; dx <= 2 && !match; dx++) {
      for (let dy = -2; dy <= 2 && !match; dy++) {
        for (const other of grid.get(`${cx + dx}:${cy + dy}`) ?? []) {
          const dist = distanceMeters(d, other);
          const sim = nameSimilarity(normName, normalizeBusinessName(other.name));
          const sameAddress = !!normAddr && normAddr === normalizeAddress(other.address);
          if ((dist <= 100 && sim >= 0.85) || (sameAddress && dist <= 300 && sim >= 0.7)) {
            match = other;
            break;
          }
          if (dist <= 30 && sim >= 0.7) nearMiss.push(other);
        }
      }
    }

    if (match) {
      mergeInto(match, d);
      merged++;
      continue;
    }
    for (const other of nearMiss) {
      for (const x of [d, other]) {
        x.needsReview = true;
        if (!x.reviewReasons.includes("possible-duplicate")) x.reviewReasons.push("possible-duplicate");
      }
    }
    kept.push(d);
    const key = cellKey(d.lat, d.lng);
    grid.set(key, [...(grid.get(key) ?? []), d]);
  }
  return { kept, merged };
}

// ------------------------------------------------------------- enrichment

/** Optional records from scripts/enrich-*.mts, merged like any other source. */
async function loadEnrichment(): Promise<Draft[]> {
  if (!existsSync(ENRICH_DIR)) return [];
  const out: Draft[] = [];
  for (const file of (await readdir(ENRICH_DIR)).filter((f) => f.endsWith(".json"))) {
    const rows = JSON.parse(await readFile(path.join(ENRICH_DIR, file), "utf8")) as Business[];
    for (const r of rows) out.push({ ...r, verified: true, reviewReasons: r.reviewReasons ?? [], needsReview: false, _brand: false });
  }
  return out;
}

// --------------------------------------------------------------------- main

async function main() {
  const boundaries = await loadBoundaries();
  const files = (await readdir(RAW_DIR)).filter((f) => f.endsWith(".json") && !f.startsWith("_") && f !== "boundaries.json");
  if (files.length === 0) throw new Error("No raw files found. Run `npm run data:import` first.");

  const seen = new Set<string>();
  const excluded: ExcludedChain[] = [];
  const drafts: Draft[] = [];
  let osmTimestamp: string | null = null;
  let rawElements = 0;

  for (const file of files) {
    const { elements, timestamp } = await readElements(file);
    if (timestamp && (!osmTimestamp || timestamp > osmTimestamp)) osmTimestamp = timestamp;
    for (const el of elements) {
      rawElements++;
      const key = `${el.type}/${el.id}`;
      if (seen.has(key)) {
        OWN_STAT.duplicateElements++;
        continue;
      }
      seen.add(key);
      const draft = toDraft(el, boundaries, excluded);
      if (draft) drafts.push(draft);
    }
  }

  drafts.push(...(await loadEnrichment()));
  const { kept, merged } = dedupe(drafts);

  // Flag uncertain records.
  const nameCounts = new Map<string, number>();
  for (const d of kept) {
    const n = normalizeBusinessName(d.name);
    nameCounts.set(n, (nameCounts.get(n) ?? 0) + 1);
  }
  const flag = (d: Draft, reason: string) => {
    d.needsReview = true;
    if (!d.reviewReasons.includes(reason)) d.reviewReasons.push(reason);
  };
  const possibleChains = new Map<string, number>();
  for (const d of kept) {
    const n = normalizeBusinessName(d.name);
    const count = nameCounts.get(n) ?? 1;
    if (count >= 3) {
      flag(d, `possible-chain (${count} locations)`);
      possibleChains.set(d.name, count);
    }
    if (d._brand) flag(d, "has-brand-tag");
    if (!d.address && !d.phone && !d.website && !d.hours) flag(d, "sparse-listing");
    if (d.town === null) flag(d, "no-town");
  }

  const businesses: Business[] = kept
    .map((d) => {
      const { _brand: _drop, ...b } = d;
      void _drop;
      return b;
    })
    .sort(
      (a, b) =>
        (a.town ?? "~").localeCompare(b.town ?? "~") || a.category.localeCompare(b.category) || a.name.localeCompare(b.name),
    );

  const report: BuildReport = {
    builtAt: new Date().toISOString(),
    osmDataTimestamp: osmTimestamp,
    rawFiles: files,
    rawElements,
    dropped: { ...OWN_STAT },
    mergedDuplicates: merged,
    kept: businesses.length,
    missingTownBoundaries: boundaries.missing,
    possibleChains: [...possibleChains.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
  };

  await writeFile(path.join(ROOT, "data", "businesses.json"), JSON.stringify(businesses));
  await writeFile(path.join(ROOT, "data", "excluded-chains.json"), JSON.stringify(excluded, null, 1));
  await writeFile(path.join(ROOT, "data", "build-report.json"), JSON.stringify(report, null, 2));

  console.log(`Raw OSM elements read:   ${rawElements}`);
  console.log(`  repeated across files: ${OWN_STAT.duplicateElements}`);
  console.log(`  outside the county:    ${OWN_STAT.outsideCounty}`);
  console.log(`  no coordinates:        ${OWN_STAT.noCoordinates}`);
  console.log(`  public / private:      ${OWN_STAT.publicOperator}`);
  console.log(`  no usable category:    ${OWN_STAT.uncategorized}`);
  console.log(`  removed as chains:     ${OWN_STAT.chains}`);
  console.log(`  merged as duplicates:  ${merged}`);
  console.log(`Businesses kept:         ${businesses.length}  (${businesses.filter((b) => b.needsReview).length} flagged for review)`);
  if (boundaries.missing.length) console.log(`Towns with no boundary in the download: ${boundaries.missing.join(", ")}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
