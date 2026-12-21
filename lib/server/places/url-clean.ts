/**
 * Strips unnecessary third-party tracking and redirect-token query parameters
 * (such as Reserve with Google's `rwg_token` or `utm_*`) from public listing URLs,
 * while preserving functional parameters like store IDs, actions, and page numbers.
 */
const EXACT_TRACKING_PARAMS = new Set([
  "rwg_token",
  "fbclid",
  "gclid",
  "gbraid",
  "wbraid",
  "msclkid",
  "yclid",
  "igshid",
  "mc_eid",
  "mc_cid",
  "mibextid",
  "y_source",
  "cmpid",
  "cmp",
  "sdref",
  "_ga",
  "_gl",
  "ref_src",
  "ref_url",
]);

export function isTrackingQueryParam(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.startsWith("utm_") || EXACT_TRACKING_PARAMS.has(lower);
}

/** Removes tracking/token query parameters from a parsed URL in place and returns whether any were removed. */
export function stripTrackingParams(url: URL): boolean {
  if (!url.search) return false;
  const parts = url.search.slice(1).split("&");
  const kept = parts.filter((part) => {
    const [name] = new URLSearchParams(part).keys();
    return name === undefined || !isTrackingQueryParam(name);
  });
  if (kept.length === parts.length) return false;
  url.search = kept.join("&");
  return true;
}

/** Strips tracking/token parameters from one URL string (or semicolon-separated OSM values). Returns the original string if unchanged. */
export function stripTrackingFromUrlValue(raw: string): { value: string; changed: boolean } {
  if (!raw.includes("?") || !/https?:\/\//i.test(raw)) return { value: raw, changed: false };
  let changed = false;
  const parts = raw.split(/;(?=\s*https?:\/\/)/i).map((part) => {
    const trimmed = part.trim();
    if (!/^https?:\/\//i.test(trimmed) || !trimmed.includes("?")) return part;
    try {
      const url = new URL(trimmed);
      if (!stripTrackingParams(url)) return part;
      changed = true;
      const lead = part.slice(0, part.indexOf(trimmed));
      const tail = part.slice(part.indexOf(trimmed) + trimmed.length);
      return `${lead}${url.href}${tail}`;
    } catch {
      return part;
    }
  });
  return changed ? { value: parts.join(";"), changed: true } : { value: raw, changed: false };
}

/** Strips tracking/token parameters from every HTTP(S) URL tag in an Overpass payload before caching to disk. */
export function sanitizeOsmPayload(body: { elements?: { tags?: Record<string, string> }[] }): boolean {
  let changed = false;
  for (const el of body.elements ?? []) {
    if (!el.tags) continue;
    for (const [key, value] of Object.entries(el.tags)) {
      if (typeof value !== "string") continue;
      const cleaned = stripTrackingFromUrlValue(value);
      if (cleaned.changed) {
        el.tags[key] = cleaned.value;
        changed = true;
      }
    }
  }
  return changed;
}
