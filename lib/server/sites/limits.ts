/**
 * Rate limits for the website builder and owner accounts. Sliding windows kept
 * in memory and, optionally, in a small file so a restart doesn't reset them.
 * They are still per server: a shared store (Redis) would be needed to enforce
 * them across several.
 *
 * The AI keys are shared by every shop owner and run on free tiers, so the
 * limits protect the quota as much as they protect against abuse.
 */
import { createHmac } from "node:crypto";

import { HttpError } from "./http.ts";
import { stateFile } from "./persist.ts";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export interface Policy {
  max: number;
  windowMs: number;
}

export const POLICIES = {
  /** Building a site costs about 5 AI calls. */
  generateBusiness: { max: 4, windowMs: HOUR },
  generateIp: { max: 12, windowMs: HOUR },
  /** Everyone together, per day: a ceiling under the free quota. */
  generateGlobal: { max: 300, windowMs: DAY },
  regenerateBusiness: { max: 30, windowMs: HOUR },
  regenerateIp: { max: 60, windowMs: HOUR },
  save: { max: 120, windowMs: HOUR },
  publish: { max: 20, windowMs: HOUR },
  otpRequestContact: { max: 4, windowMs: HOUR },
  otpRequestContactBurst: { max: 1, windowMs: MIN },
  otpRequestIp: { max: 10, windowMs: HOUR },
  otpConfirmIp: { max: 20, windowMs: HOUR },
  /** Owner account sign-in: codes sent and guesses made, per email and per address. */
  accountSendIp: { max: 10, windowMs: HOUR },
  accountSendCooldown: { max: 1, windowMs: MIN },
  accountSendEmail: { max: 5, windowMs: HOUR },
  accountSendEmailDaily: { max: 20, windowMs: DAY },
  /** Everyone together: codes mailed to addresses not seen here before, so sign-up can't be used to spam. */
  accountSignupGlobal: { max: 100, windowMs: DAY },
  accountVerifyIp: { max: 30, windowMs: HOUR },
  accountVerifyEmail: { max: 15, windowMs: HOUR },
  /** "Continue with Google": starts and returns, per address. */
  googleStartIp: { max: 40, windowMs: HOUR },
  googleSignInIp: { max: 30, windowMs: HOUR },
  /** Changes a signed-in owner makes: promotions, and asking to move to a new email. */
  accountEdit: { max: 60, windowMs: HOUR },
  accountEmailChange: { max: 5, windowMs: HOUR },
  /** Owner analytics. The address limit applies before sign-in is even checked. */
  analyticsIp: { max: 900, windowMs: HOUR },
  analyticsRead: { max: 600, windowMs: HOUR },
  analyticsWrite: { max: 90, windowMs: HOUR },
  analyticsExport: { max: 30, windowMs: HOUR },
  analyticsImport: { max: 12, windowMs: HOUR },
  /** Model calls for recommendations and drafts, per business, and for everyone per day. */
  analyticsAiBusiness: { max: 8, windowMs: HOUR },
  analyticsAiGlobal: { max: 200, windowMs: DAY },
  /** Voice Inbox. A note costs about 6 AI calls, up to 12 when drafts are rewritten. */
  /** Owner assistants (Monday Brief, Quiet-Hour Fill, Neighbor Swap, Proof report). */
  assistIp: { max: 600, windowMs: HOUR },
  assistRead: { max: 600, windowMs: HOUR },
  assistWrite: { max: 120, windowMs: HOUR },
  /** Runs that may call a model: per business, and for everyone in a day. */
  assistAiBusiness: { max: 12, windowMs: HOUR },
  assistAiGlobal: { max: 150, windowMs: DAY },
  /** "What customers keep saying". A run reads new reviews and may rewrite one suggestion. */
  themesIp: { max: 900, windowMs: HOUR },
  themesRead: { max: 900, windowMs: HOUR },
  themesWrite: { max: 90, windowMs: HOUR },
  themesAiBusiness: { max: 8, windowMs: HOUR },
  themesAiGlobal: { max: 100, windowMs: DAY },
  /** Business tools (partner finder, promotion drafts): owners only. The address limit applies before sign-in is checked. */
  toolsIp: { max: 600, windowMs: HOUR },
  toolsRun: { max: 30, windowMs: HOUR },
  /** Every model job the engine starts, across all owners: the daily budget cap. */
  aiJobsDaily: { max: 2_000, windowMs: DAY },

  voiceIp: { max: 600, windowMs: HOUR },
  voiceRead: { max: 600, windowMs: HOUR },
  voiceWrite: { max: 200, windowMs: HOUR },
  voiceNote: { max: 30, windowMs: HOUR },
  /** Past these, notes are still sorted, by plain rules. */
  voiceAiBusiness: { max: 12, windowMs: HOUR },
  voiceAiGlobal: { max: 150, windowMs: DAY },
  /** Reply Radar. */
  radarIp: { max: 900, windowMs: HOUR },
  radarRead: { max: 600, windowMs: HOUR },
  radarWrite: { max: 200, windowMs: HOUR },
  radarPaste: { max: 60, windowMs: HOUR },
  radarCheck: { max: 20, windowMs: HOUR },
  /** AI runs: a run costs a sorting call, one per reply, and a review. */
  radarAiBusiness: { max: 10, windowMs: HOUR },
  radarAiGlobal: { max: 100, windowMs: DAY },
  /** Replies emailed on an owner's tap. Kept low: this is mail to addresses strangers typed. */
  radarSend: { max: 20, windowMs: HOUR },
  radarSendBusiness: { max: 50, windowMs: DAY },
  radarSendGlobal: { max: 200, windowMs: DAY },
  /** The public contact form on published websites. */
  radarFormIp: { max: 5, windowMs: HOUR },
  radarFormBusiness: { max: 30, windowMs: DAY },
  radarFormGlobal: { max: 400, windowMs: DAY },
  /** Anonymous clicks reported by listings and published pages. */
  trackIp: { max: 240, windowMs: HOUR },
  trackBusiness: { max: 3000, windowMs: DAY },
  upload: { max: 30, windowMs: HOUR },
  optOutIp: { max: 10, windowMs: HOUR },
  read: { max: 600, windowMs: HOUR },
} satisfies Record<string, Policy>;

export function createLimiter(
  now: () => number = Date.now,
  /** Keeps counts across restarts. Keys (which hold addresses) are only written as HMACs. */
  persist?: { file: string; secret: string; delayMs?: number },
) {
  const saved = persist ? stateFile<[string, number[]][]>(persist.file) : null;
  const hits = new Map<string, number[]>(
    (saved?.read() ?? []).map(([k, v]): [string, number[]] => [k, v.filter((at) => now() - at < DAY)]).filter(([, v]) => v.length),
  );
  const stored = (key: string) => (persist ? createHmac("sha256", persist.secret).update(`limit:${key}`).digest("hex") : key);
  let timer: ReturnType<typeof setTimeout> | null = null;

  /** Writes now whatever is waiting to be written. */
  function flush() {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    saved?.write([...hits]);
  }

  /** Gathers a burst of requests into one write. */
  function changed() {
    if (!saved || timer) return;
    timer = setTimeout(flush, persist?.delayMs ?? 500);
    timer.unref?.();
  }

  function check(rawKey: string, policy: Policy): { ok: true } | { ok: false; retryAfterSeconds: number } {
    const key = stored(rawKey);
    const t = now();
    const recent = (hits.get(key) ?? []).filter((at) => t - at < policy.windowMs);
    if (recent.length >= policy.max) {
      hits.set(key, recent);
      return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((recent[0] + policy.windowMs - t) / 1000)) };
    }
    recent.push(t);
    hits.set(key, recent);
    changed();
    if (hits.size > 20_000) {
      for (const [k, v] of hits) if (v.every((at) => t - at >= DAY)) hits.delete(k);
    }
    return { ok: true };
  }

  /**
   * Counts against every (key, policy) pair and throws a 429 at the first one
   * that is full. Counting happens even for the pairs checked before the
   * failure; that is intentional, so hammering one limit cannot be free.
   */
  function enforce(pairs: [string, Policy][], message = "Too many requests. Please wait a bit and try again."): void {
    for (const [key, policy] of pairs) {
      const r = check(key, policy);
      if (!r.ok) {
        throw new HttpError(429, "RATE_LIMITED", message, { headers: { "Retry-After": String(r.retryAfterSeconds) } });
      }
    }
  }

  return {
    check,
    enforce,
    flush,
    reset: () => {
      hits.clear();
      changed();
    },
  };
}

export type Limiter = ReturnType<typeof createLimiter>;
