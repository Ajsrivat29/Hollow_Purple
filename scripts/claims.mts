/**
 * The operator's view of business claims.
 *
 *   npm run claims                          list claims, waiting ones first
 *   npm run claims -- approve <businessId>  let the owner publish and post promotions
 *   npm run claims -- release <businessId>  take the business back from a wrong claimant
 *
 * Release deletes that claimant's draft, photos, promotions, visitor counts and
 * analytics data, and takes their website offline. Works while the server is running.
 */
import path from "node:path";

import { approveClaim, listClaims, releaseClaim } from "../lib/server/account/claims.ts";
import { createInsights } from "../lib/server/account/insights.ts";
import { createAccountSessions } from "../lib/server/account/session.ts";
import { createAnalyticsStore } from "../lib/server/analytics/store.ts";
import { loadServerEnv } from "../lib/server/env.ts";
import { resolveSecret } from "../lib/server/sites/session.ts";
import { createSiteStore, sitesDir } from "../lib/server/sites/store.ts";

const result = loadServerEnv();
if (!result.ok) {
  console.error("Environment problems (values are never shown):");
  for (const p of result.problems) console.error(`  - ${p}`);
  process.exit(1);
}
const env = result.env;
const dir = sitesDir(env.sitesDataDir);
const store = createSiteStore(dir);
const [command = "list", businessId] = process.argv.slice(2);

/** OpenStreetMap ids link to the listing, which helps an operator check who it is. */
const mapLink = (id: string) => {
  const m = id.match(/^osm-(node|way|relation)-(\d+)$/);
  return m ? `https://www.openstreetmap.org/${m[1]}/${m[2]}` : "";
};

try {
  if (command === "list") {
    const rows = await listClaims(store);
    if (!rows.length) console.log(`No claims in ${dir}.`);
    for (const r of rows) {
      console.log(`${r.approved ? "approved" : "WAITING "}  ${r.businessId}  ${r.name ?? ""}`);
      console.log(`          claimed ${r.claimedAt.slice(0, 10)} by ${r.contact}${r.matchesListing ? " (matches the listing)" : ""}, site: ${r.status}  ${mapLink(r.businessId)}`);
    }
    // Without an explicit setting it depends on how the server was started, which this script can't see.
    console.log(`Claim review: ${process.env.CLAIM_REVIEW?.trim() || "not set, so required on a production server and off in development"}.`);
  } else if ((command === "approve" || command === "release") && businessId) {
    if (command === "approve") await approveClaim(store, businessId);
    else {
      // Only needed to find and delete the claimant's sessions, which are listed by fingerprint.
      const sessions = createAccountSessions({ dir: path.join(dir, "account-sessions"), secret: resolveSecret(env.sessionSecret, false, dir) });
      await releaseClaim(store, businessId, createInsights({ dir: path.join(dir, "insights") }), new Date(), createAnalyticsStore(path.join(dir, "analytics")), sessions);
    }
    console.log(`${command === "approve" ? "Approved" : "Released"} ${businessId}.`);
  } else {
    console.error("Usage: npm run claims [-- approve <businessId> | release <businessId>]");
    process.exit(1);
  }
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
