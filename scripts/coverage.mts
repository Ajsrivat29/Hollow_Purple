/**
 * Stage 1c: coverage report for data/businesses.json.
 *
 *   npm run data:coverage
 *
 * Prints (and saves to data/coverage-report.md):
 *   - businesses per town, with a per-1,000-residents rate
 *   - businesses per category, and a town × category grid
 *   - how complete the fields are (address, phone, website, hours)
 *   - businesses with missing coordinates
 *   - towns whose counts look suspiciously low
 * Exits with code 2 when a town has zero businesses or looks too low, so the
 * report can gate a deploy.
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { BUSINESS_CATEGORIES } from "../config/business-categories.ts";
import { MUNICIPALITIES } from "../config/essex-municipalities.ts";
import { pad } from "./lib/util.mts";
import type { Business, BuildReport } from "./lib/types.mts";

const ROOT = process.cwd();
/** A town is "suspiciously low" below this share of the county's median rate. */
const LOW_SHARE = 0.4;
/** Towns this big should have at least one of every core category. */
const BIG_TOWN = 10_000;
const CORE = ["restaurants", "cafes", "salons", "auto-home", "medical", "retail", "groceries"] as const;

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const pct = (n: number, d: number) => (d === 0 ? "0%" : `${Math.round((n / d) * 100)}%`);

async function main() {
  const businesses = JSON.parse(await readFile(path.join(ROOT, "data", "businesses.json"), "utf8")) as Business[];
  let build: BuildReport | null = null;
  try {
    build = JSON.parse(await readFile(path.join(ROOT, "data", "build-report.json"), "utf8")) as BuildReport;
  } catch {
    // The report still works without build stats.
  }

  const lines: string[] = [];
  const out = (line = "") => lines.push(line);

  const byTown = new Map<string, Business[]>();
  for (const b of businesses) byTown.set(b.town ?? "(none)", [...(byTown.get(b.town ?? "(none)") ?? []), b]);

  const rows = MUNICIPALITIES.map((m) => {
    const list = byTown.get(m.slug) ?? [];
    return { m, count: list.length, per1k: (list.length / m.population) * 1000, list };
  });
  const medianRate = median(rows.map((r) => r.per1k));
  const lowTowns = rows.filter((r) => r.count === 0 || r.per1k < medianRate * LOW_SHARE);

  out(`# Essex Local — coverage report`);
  out();
  out(`Businesses: **${businesses.length}** across **${rows.filter((r) => r.count > 0).length} of ${MUNICIPALITIES.length}** municipalities.`);
  if (build) out(`OpenStreetMap data from ${build.osmDataTimestamp ?? "unknown date"}; dataset built ${build.builtAt}.`);
  out();

  out(`## Per town`);
  out();
  out("```");
  out(`${pad("Town", 24)}${pad("Count", 7, true)}${pad("per 1k", 9, true)}${pad("Flagged", 9, true)}  Note`);
  for (const r of [...rows].sort((a, b) => b.count - a.count)) {
    const flagged = r.list.filter((b) => b.needsReview).length;
    const note = r.count === 0 ? "EMPTY" : lowTowns.includes(r) ? "LOW" : "";
    out(`${pad(r.m.name, 24)}${pad(r.count, 7, true)}${pad(r.per1k.toFixed(1), 9, true)}${pad(flagged, 9, true)}  ${note}`);
  }
  const stray = byTown.get("(none)")?.length ?? 0;
  if (stray) out(`${pad("(no town)", 24)}${pad(stray, 7, true)}`);
  out(`${pad("Median per 1k", 24)}${pad("", 7)}${pad(medianRate.toFixed(1), 9, true)}`);
  out("```");
  out();

  out(`## Per category`);
  out();
  out("```");
  for (const c of BUSINESS_CATEGORIES) {
    const n = businesses.filter((b) => b.category === c.id).length;
    out(`${pad(c.label, 26)}${pad(n, 6, true)}  ${pad(pct(n, businesses.length), 4, true)}`);
  }
  out("```");
  out();

  out(`## Town × category`);
  out();
  out("```");
  out(`${pad("", 18)}${BUSINESS_CATEGORIES.map((c) => pad(c.id.slice(0, 5), 6, true)).join("")}`);
  for (const r of rows) {
    out(`${pad(r.m.name.slice(0, 17), 18)}${BUSINESS_CATEGORIES.map((c) => pad(r.list.filter((b) => b.category === c.id).length, 6, true)).join("")}`);
  }
  out("```");
  out();

  out(`## How complete is each field?`);
  out();
  out("```");
  const fields: [string, (b: Business) => unknown][] = [
    ["Street address", (b) => b.address],
    ["ZIP code", (b) => b.zip],
    ["Phone", (b) => b.phone],
    ["Website", (b) => b.website],
    ["Opening hours", (b) => b.hours],
  ];
  for (const [label, get] of fields) {
    const n = businesses.filter((b) => get(b)).length;
    out(`${pad(label, 18)}${pad(n, 6, true)}  ${pad(pct(n, businesses.length), 4, true)}`);
  }
  const verified = businesses.filter((b) => b.verified).length;
  const review = businesses.filter((b) => b.needsReview).length;
  out(`${pad("Verified", 18)}${pad(verified, 6, true)}  ${pad(pct(verified, businesses.length), 4, true)}`);
  out(`${pad("Needs review", 18)}${pad(review, 6, true)}  ${pad(pct(review, businesses.length), 4, true)}`);
  out("```");
  out();

  const noCoords = businesses.filter((b) => !Number.isFinite(b.lat) || !Number.isFinite(b.lng));
  out(`## Missing coordinates`);
  out();
  out(`In the dataset: **${noCoords.length}**. ` + (build ? `Dropped during the build for having none: **${build.dropped.noCoordinates ?? 0}**.` : ""));
  for (const b of noCoords.slice(0, 20)) out(`- ${b.name} (${b.id})`);
  out();

  out(`## Review reasons`);
  out();
  const reasons = new Map<string, number>();
  for (const b of businesses) for (const r of b.reviewReasons) reasons.set(r.replace(/ \(.*\)/, ""), (reasons.get(r.replace(/ \(.*\)/, "")) ?? 0) + 1);
  out("```");
  for (const [r, n] of [...reasons.entries()].sort((a, b) => b[1] - a[1])) out(`${pad(r, 26)}${pad(n, 6, true)}`);
  out("```");
  out();

  out(`## Suspiciously low towns`);
  out();
  const problems: string[] = [];
  for (const r of lowTowns) {
    problems.push(`${r.m.name}: ${r.count} businesses (${r.per1k.toFixed(1)} per 1,000 residents vs. county median ${medianRate.toFixed(1)})`);
  }
  for (const r of rows) {
    if (r.m.population < BIG_TOWN || r.count === 0) continue;
    const missing = CORE.filter((c) => !r.list.some((b) => b.category === c));
    if (missing.length) problems.push(`${r.m.name}: no ${missing.join(", ")} listed (town has ~${r.m.population.toLocaleString()} residents)`);
  }
  if (build?.missingTownBoundaries.length) {
    problems.push(`No boundary polygon in the download for: ${build.missingTownBoundaries.join(", ")} (assigned by address / nearest centre instead)`);
  }
  if (problems.length === 0) out("None.");
  for (const p of problems) out(`- ${p}`);
  out();

  if (build?.possibleChains.length) {
    out(`## Names that appear 3+ times (possible chains — add to config/chains.ts to hide)`);
    out();
    out(build.possibleChains.slice(0, 40).map((c) => `${c.name} (${c.count})`).join(", "));
    out();
  }

  const text = lines.join("\n");
  await writeFile(path.join(ROOT, "data", "coverage-report.md"), text + "\n");
  console.log(text.replace(/```/g, ""));
  if (rows.some((r) => r.count === 0) || lowTowns.length) process.exitCode = 2;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
