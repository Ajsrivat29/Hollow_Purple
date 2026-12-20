/**
 * Prints the AI audit log: every feature run, which models planned, wrote and
 * reviewed it, the reviewer's scores, tokens, and whether it proves live AI work.
 *
 *   npm run ai:audit                      # the app's data folder, last 3 days
 *   npm run ai:audit -- .ai-live-data/sites --days=1 --feature=assist-brief
 *
 * The log holds no prompts, replies, customer details or keys.
 */
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import type { AuditRun } from "../lib/server/ai/audit.ts";

const args = process.argv.slice(2);
const flag = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const dataDir = args.find((a) => !a.startsWith("--")) ?? process.env.SITES_DATA_DIR ?? path.join("data", "sites");
const dir = path.join(dataDir, "state", "ai-audit");
const days = Number(flag("days") ?? 3);
const feature = flag("feature");

if (!existsSync(dir)) {
  console.log(`No audit log yet at ${dir}. It appears after the first AI run.`);
  process.exit(0);
}

const files = (await readdir(dir)).filter((f) => f.endsWith(".jsonl")).sort().slice(-days);
const runs: AuditRun[] = [];
for (const f of files) for (const line of (await readFile(path.join(dir, f), "utf8")).split("\n").filter(Boolean)) runs.push(JSON.parse(line) as AuditRun);

let live = 0;
for (const run of runs.filter((r) => !feature || r.feature === feature)) {
  const answered = run.calls.filter((c) => c.ok);
  const count = (stage: string) => answered.filter((c) => c.stage === stage).length;
  const proves = count("plan") >= 1 && count("work") >= 1 && count("review") >= 1;
  if (proves) live++;
  const tokens = answered.reduce((n, c) => n + (c.tokensIn ?? 0) + (c.tokensOut ?? 0), 0);
  console.log(
    `${new Date(run.startedAt).toISOString().slice(0, 19)}  ${run.feature.padEnd(18)} ${run.businessId.padEnd(22)} ${run.outcome.padEnd(6)}${run.reason ? ` (${run.reason})` : ""}  ${(run.ms / 1000).toFixed(1)}s`,
  );
  console.log(
    `    plan ${count("plan")} · work ${count("work")} · review ${count("review")} · refused ${answered.filter((c) => c.refused).length} · failed ${run.calls.filter((c) => !c.ok).length} · ${tokens} tokens · scores [${run.scores.map((s) => s.score).join(",")}] · ${proves ? "LIVE AI" : "not proven"}`,
  );
  console.log(`    ${[...new Set(answered.map((c) => `${c.stage}:${c.provider}@${c.host}`))].join("  ")}`);
}
console.log(`\n${runs.length} runs, ${live} with a plan, worker and reviewer call answered by a provider.`);
