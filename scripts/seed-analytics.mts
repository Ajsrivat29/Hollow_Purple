/**
 * Demo data for Owner Analytics: three invented owners to sign in as, each
 * seeing only their own invented businesses.
 *
 *   npm run analytics:seed              add or refresh the demo owners
 *   npm run analytics:seed -- --remove  take them away again
 *
 * Works while the server is running. Nothing here touches a real listing.
 */
import path from "node:path";

import { createInsights } from "../lib/server/account/insights.ts";
import { DEMO_OWNERS, removeDemo, seedDemo } from "../lib/server/analytics/seed.ts";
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
if (env.production) {
  console.error("Demo owners are for local use. Not seeding a production setup.");
  process.exit(1);
}
const dir = sitesDir(env.sitesDataDir);
const deps = {
  store: createSiteStore(dir),
  analytics: createAnalyticsStore(path.join(dir, "analytics")),
  insights: createInsights({ dir: path.join(dir, "insights") }),
  secret: resolveSecret(env.sessionSecret, env.production, dir),
};

try {
  if (process.argv.includes("--remove")) {
    await removeDemo(deps);
    console.log("Demo owners removed.");
  } else {
    await seedDemo(deps);
    console.log(`Demo data is ready in ${dir}.\n`);
    console.log("Sign in at http://localhost:3000/account, then open Owner Analytics. Codes print in the `npm run dev` terminal.");
    for (const owner of DEMO_OWNERS) console.log(`  ${owner.name.padEnd(6)} ${owner.email.padEnd(26)} ${owner.businesses.length === 1 ? "1 business" : `${owner.businesses.length} businesses`}`);
    if (env.mail && env.mail.provider !== "console") {
      console.log("\nReal email is set up, so codes would be mailed to these made-up addresses. Run the server with MAIL_PROVIDER=console for the demo.");
    }
  }
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
