/**
 * Wires the website builder and the owner account to the real world:
 * environment, disk, AI clients, email. Everything is created once per server process and shared.
 * Routes import from here; tests build their own service with fakes.
 */
import path from "node:path";

import { countableBusiness, countVisit, createInsights, type Insights, type VisitKind } from "../account/insights.ts";
import { createAccountService, type AccountService } from "../account/service.ts";
import { ACCOUNT_COOKIE, createAccountSessions, type AccountSessions } from "../account/session.ts";
import { createToolsDoor, type ToolsDoor } from "../account/tools-door.ts";
import type { AmicableService } from "../amicable/service.ts";
import { createUsers } from "../account/users.ts";
import { createIngest, type Ingest, type Visitor } from "../analytics/ingest.ts";
import { createAnalyticsService, type AnalyticsService } from "../analytics/service.ts";
import { createAnalyticsStore } from "../analytics/store.ts";
import { createGoogleClient, type GoogleClient } from "../auth/google.ts";
import { createVoiceService, type VoiceService } from "../voice/service.ts";
import { createAssistService, type AssistService } from "../assist/service.ts";
import { createThemesService, type ThemesService } from "../themes/service.ts";
import { createAuditSink, recordCall, setAuditSink } from "../ai/audit.ts";
import { createGmailClient } from "../radar/gmail.ts";
import { createRadarService, type RadarService } from "../radar/service.ts";
import { aiKeysOf, getServerEnv, hasAiKey, redactSecrets, type ServerEnv } from "../env.ts";
import { AiUnavailableError, createAiClient, type AiClient } from "../ai/providers.ts";
import { createMailer, type Mailer } from "../mail/mailer.ts";
import { clientIp } from "./http.ts";
import { createLimiter, POLICIES, type Limiter } from "./limits.ts";
import { consoleSender, createOtpService, mailSender, type OtpSender } from "./otp.ts";
import { createSitesService, type Caller, type SitesService } from "./service.ts";
import { OWNER_COOKIE, cookieHeader, decodeSession, readCookie, resolveSecret, type OwnerSession } from "./session.ts";
import { AI_PROVIDERS } from "../../../config/ai-models.ts";
import type { ClickAction } from "../../analytics/types.ts";
import { databaseUrl, neonQuery } from "../storage/files.ts";
import { createPostgresRateLimitStore } from "../storage/rate-limit-store.ts";
import { getSiteStore, sitesDir, type SiteStore } from "./store.ts";

interface Runtime {
  service: SitesService;
  account: AccountService;
  accountSessions: AccountSessions;
  /** Null when "Continue with Google" isn't set up. */
  google: GoogleClient | null;
  analytics: AnalyticsService;
  voice: VoiceService;
  radar: RadarService;
  assist: AssistService;
  themes: ThemesService;
  /** Amicable's workspace and assistant. Loaded on first use: it brings its own database. */
  amicable: () => Promise<AmicableService>;
  /** Who may use the Business tools. */
  toolsDoor: ToolsDoor;
  ingest: Ingest;
  insights: Insights;
  store: SiteStore;
  secret: string;
  env: ServerEnv;
  limiter: Limiter;
  /** The shared AI client, or null when no key is set. */
  ai: () => AiClient | null;
}

const KEY = "__essexLocalSitesRuntime";

/** Listing-claim codes: through the real mailer if there is one, else the development console. */
function otpSenderFor(env: ServerEnv, mailer: Mailer | null): OtpSender | null {
  if (mailer && mailer.provider !== "console") return mailSender(mailer);
  return env.production ? null : consoleSender();
}

async function listingFor(businessId: string) {
  const { getPlace } = await import("../places/search");
  return (await getPlace(businessId)).place;
}

/** What drafts may say about a business whose owner hasn't entered it: the public listing. */
async function publicListing(businessId: string) {
  const place = await listingFor(businessId);
  return {
    name: place.name,
    kind: place.typeLabel,
    town: place.locality,
    address: place.fullAddress || null,
    phone: place.phone,
    hours: place.hours ?? [],
    about: place.summary,
  };
}

/** Neighbor Swap's candidates: public listing fields only (name, kind, town, position), never anything an owner stored. */
async function directoryFor(businessId: string) {
  const { allListings } = await import("../places/search");
  const toListing = (p: { id: string; name: string; typeLabel: string | null; categoryId: string | null; locality: string | null; location: { lat: number; lng: number } }) => ({
    id: p.id,
    name: p.name,
    kind: p.typeLabel,
    category: p.categoryId,
    town: p.locality,
    lat: p.location.lat,
    lng: p.location.lng,
  });
  const me = await listingFor(businessId).then(toListing, () => null);
  const all = (await allListings({ keyword: "", town: "essex" })).map(toListing);
  return { me, all };
}

function create(): Runtime {
  const env = getServerEnv();
  const dataDir = sitesDir(env.sitesDataDir);
  const secret = resolveSecret(env.sessionSecret, env.production, dataDir);
  const store = getSiteStore(dataDir);
  const dbUrl = databaseUrl();
  const sharedLimits = dbUrl ? { store: createPostgresRateLimitStore(neonQuery(dbUrl, process.env, { retry: false })), secret } : undefined;
  const limiter = createLimiter(Date.now, { file: path.join(dataDir, "state", "limits.json"), secret }, sharedLimits);
  const mailer = env.mail ? createMailer(env.mail) : null;
  const otp = createOtpService({ secret, sender: otpSenderFor(env, mailer), file: path.join(dataDir, "state", "claim-codes.json") });
  const insights = createInsights({ dir: path.join(dataDir, "insights") });
  const accountSessions = createAccountSessions({ dir: path.join(dataDir, "account-sessions"), secret });
  const analyticsStore = createAnalyticsStore(path.join(dataDir, "analytics"));
  const ingest = createIngest({ analytics: analyticsStore, secret, claimReview: env.claimReview });

  // Which models did each feature run's work: content-free, under state/ai-audit.
  setAuditSink(createAuditSink(path.join(dataDir, "state", "ai-audit")));

  let ai: AiClient | null = null;
  /** One client for everything that calls a model, or null when no key is set. */
  const aiClient = (): AiClient | null => {
    if (!hasAiKey(env)) return null;
    ai ??= createAiClient({
      keys: aiKeysOf(env),
      // Model, provider, host, time, tokens and outcome only. Never prompts, replies or keys.
      log: (e) => {
        recordCall(e);
        console.log(
          redactSecrets(
            `[ai] role=${e.role} provider=${e.provider}${e.key ? ` key=${e.key}` : ""} host=${e.host} model=${e.model} ms=${e.ms} ok=${e.ok} attempt=${e.attempt}${e.tokensIn !== undefined ? ` tokens=${e.tokensIn}/${e.tokensOut ?? 0}` : ""}${e.error ? ` error=${e.error}` : ""}${e.why ? ` why="${e.why}"` : ""}`,
            env,
          ),
        );
      },
    });
    return ai;
  };

  const account = createAccountService({
    store,
    limiter,
    otp: createOtpService({ secret, sender: null, file: path.join(dataDir, "state", "account-codes.json") }),
    sessions: accountSessions,
    users: createUsers({ dir: path.join(dataDir, "users"), secret }),
    claimReview: env.claimReview,
    insights,
    analytics: analyticsStore,
    fallbackName: async (businessId) => (await analyticsStore.tenant(businessId).profile())?.name || null,
    mailer,
    listing: async (businessId) => {
      const place = await listingFor(businessId);
      return { name: place.name, offers: place.offers ?? (place.offer ? [place.offer] : []) };
    },
    otpDevEcho: env.otpDevEcho && !env.production,
    log: (line) => console.log(line),
  });

  const analytics = createAnalyticsService({
    store,
    analytics: analyticsStore,
    sessions: accountSessions,
    account,
    limiter,
    secret,
    ai: aiClient,
    claimReview: env.claimReview,
    listing: async (businessId) => {
      const place = await listingFor(businessId);
      return { name: place.name, categoryId: place.categoryId };
    },
    log: (line) => console.log(line),
  });

  const voice = createVoiceService({
    store,
    analytics: analyticsStore,
    sessions: accountSessions,
    limiter,
    ai: aiClient,
    listing: publicListing,
    log: (line) => console.log(line),
  });

  const radar = createRadarService({
    store,
    analytics: analyticsStore,
    sessions: accountSessions,
    limiter,
    ai: aiClient,
    listing: publicListing,
    mailer,
    gmail: env.gmail && env.google ? createGmailClient(env.google, { baseUrl: env.gmailBaseUrl }) : null,
    secret,
    claimReview: env.claimReview,
    log: (line) => console.log(line),
  });

  const assist = createAssistService({
    store,
    analytics: analyticsStore,
    numbers: analytics,
    sessions: accountSessions,
    account,
    limiter,
    ai: aiClient,
    directory: directoryFor,
    claimReview: env.claimReview,
    log: (line) => console.log(line),
  });

  const themes = createThemesService({
    store,
    analytics: analyticsStore,
    numbers: analytics,
    sessions: accountSessions,
    limiter,
    ai: aiClient,
    log: (line) => console.log(line),
  });

  const toolsDoor = createToolsDoor({ store, sessions: accountSessions, limiter, log: (line) => console.log(line) });

  const service = createSitesService({
    store,
    limiter,
    otp,
    ai: () => {
      const client = aiClient();
      if (!client) throw new AiUnavailableError(AI_PROVIDERS.map((p) => `${p}: not configured`));
      return client;
    },
    otpDevEcho: env.otpDevEcho && !env.production,
    claimReview: env.claimReview,
    note: (line) => console.log(line),
    listingPhone: async (businessId) => (await listingFor(businessId)).phone,
    log: (e) =>
      console.log(`[ai-step] req=${e.requestId} step=${e.step} provider=${e.provider} model=${e.model} fellBack=${e.fellBack} calls=${e.calls}`),
  });
  const google = env.google ? createGoogleClient(env.google) : null;

  let amicableReady: Promise<AmicableService> | null = null;
  const amicable = () =>
    (amicableReady ??= import("../amicable/service.ts").then(({ createAmicableService }) =>
      createAmicableService({
        store,
        sessions: accountSessions,
        limiter,
        analytics: analyticsStore,
        voice,
        dataDir,
        claimReview: env.claimReview,
        mailer,
        // Checked with the other settings above.
        appUrl: process.env.APP_URL?.trim().replace(/\/+$/, "") || "http://localhost:3000",
        listing: async (businessId) => {
          const [listing, place] = [await publicListing(businessId), await listingFor(businessId)];
          return { ...listing, categoryId: place.categoryId };
        },
        log: (line) => console.log(line),
      }),
    ));
  return { amicable, service, account, accountSessions, google, analytics, voice, radar, assist, themes, toolsDoor, ingest, insights, store, secret, env, limiter, ai: aiClient };
}

export function getRuntime(): Runtime {
  const g = globalThis as unknown as Record<string, Runtime | undefined>;
  return (g[KEY] ??= create());
}

export async function callerFrom(req: Request, rt: Runtime): Promise<Caller> {
  const cookies = req.headers.get("cookie");
  const session = decodeSession(readCookie(cookies, OWNER_COOKIE), rt.secret);
  const account = await rt.accountSessions.get(readCookie(cookies, ACCOUNT_COOKIE));
  return { ip: clientIp(req), session, accountHash: account?.contactHash ?? null, accountActive: account?.active ?? null };
}

export function sessionCookie(session: OwnerSession, rt: Runtime): string {
  return cookieHeader(session, rt.secret, rt.env.production);
}

/** Everything about a visitor that counting needs, read while the request is still here. */
function readVisitor(req: Request) {
  const cookies = req.headers.get("cookie");
  return {
    userAgent: req.headers.get("user-agent"),
    ip: clientIp(req),
    referer: req.headers.get("referer"),
    host: req.headers.get("x-forwarded-host") ?? req.headers.get("host"),
    accountToken: readCookie(cookies, ACCOUNT_COOKIE),
    ownerCookie: readCookie(cookies, OWNER_COOKIE),
  };
}

function audienceOf(rt: Runtime, businessId: string, v: ReturnType<typeof readVisitor>) {
  return {
    deps: { store: rt.store, insights: rt.insights, sessions: rt.accountSessions },
    visit: { businessId, userAgent: v.userAgent, accountToken: v.accountToken, ownerSession: decodeSession(v.ownerCookie, rt.secret) },
    visitor: { ip: v.ip, userAgent: v.userAgent ?? "", referer: v.referer, host: v.host } satisfies Visitor,
  };
}

/**
 * Reads what's needed from the request now, and returns the counting to run
 * after the response. Counting must never break or slow down a page.
 */
export function visitCounter(req: Request, businessId: string, kind: VisitKind): () => Promise<void> {
  const seen = readVisitor(req);
  return async () => {
    try {
      const rt = getRuntime();
      const { deps, visit, visitor } = audienceOf(rt, businessId, seen);
      const record = await countVisit(deps, { ...visit, kind });
      if (record) await rt.ingest.view(record, kind, visitor);
    } catch (err) {
      console.warn("[insights] could not count a visit:", (err as Error).name);
    }
  };
}

/** The same for a click on "call", "directions" or "order". */
export function clickCounter(req: Request, businessId: string, action: ClickAction, page: VisitKind): () => Promise<void> {
  const seen = readVisitor(req);
  return async () => {
    try {
      const rt = getRuntime();
      const { deps, visit, visitor } = audienceOf(rt, businessId, seen);
      const record = await countableBusiness(deps, visit);
      if (record && (await rt.limiter.checkAsync(`track:business:${businessId}`, POLICIES.trackBusiness)).ok) await rt.ingest.click(record, action, page, visitor);
    } catch (err) {
      console.warn("[insights] could not count a click:", (err as Error).name);
    }
  };
}
