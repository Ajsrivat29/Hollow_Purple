/**
 * Loaded into the isolated live-proof server with NODE_OPTIONS=--import, before
 * any app code. It wraps fetch to:
 *
 *  - write one line per outbound request to AI_LIVE_NET_LOG: time, method, host,
 *    path, status and milliseconds. Never headers, bodies, queries or keys.
 *  - refuse any AI provider request once AI_LIVE_CALL_CAP of them have been made
 *    (counted across every process and restart of this run, from the log itself),
 *    so a live run can never go past its cap.
 *
 * Only used by scripts/ai-live-proof.mts. The app never loads it.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";

const LOG = process.env.AI_LIVE_NET_LOG;
const CAP = Number(process.env.AI_LIVE_CALL_CAP ?? 0);
const AI_HOSTS = new Set(["generativelanguage.googleapis.com", "api.groq.com", "openrouter.ai", "integrate.api.nvidia.com"]);

const aiCallsSoFar = () =>
  existsSync(LOG)
    ? readFileSync(LOG, "utf8")
        .split("\n")
        .filter((line) => line && AI_HOSTS.has(JSON.parse(line).host)).length
    : 0;

if (LOG && typeof globalThis.fetch === "function") {
  const original = globalThis.fetch;
  globalThis.fetch = async function recordedFetch(input, init) {
    let url;
    try {
      url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    } catch {
      return original(input, init);
    }
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "::1";
    if (local) return original(input, init);
    const ai = AI_HOSTS.has(url.host);
    if (ai && CAP > 0 && aiCallsSoFar() >= CAP) {
      appendFileSync(LOG, `${JSON.stringify({ t: new Date().toISOString(), method: init?.method ?? "GET", host: "CAP-REFUSED", path: url.host, status: 0, ms: 0 })}\n`);
      throw new Error("live proof call cap reached");
    }
    const started = performance.now();
    const line = (status) =>
      appendFileSync(
        LOG,
        `${JSON.stringify({ t: new Date().toISOString(), pid: process.pid, method: init?.method ?? "GET", host: url.host, path: url.pathname, status, ms: Math.round(performance.now() - started) })}\n`,
      );
    try {
      const res = await original(input, init);
      line(res.status);
      return res;
    } catch (err) {
      line(0);
      throw err;
    }
  };
}
