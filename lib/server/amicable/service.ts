/**
 * The only way into Amicable.
 *
 * Signed-in owners reach their own business through `owner`, which follows the
 * same rule as every other owner route: the business comes from the server-side
 * session, and naming any other one answers 404 and is logged. Customers reach
 * a business's chat, call and ordering pages through `visitor`, only while the
 * business is claimed and allowed to publish.
 *
 * Relative imports, so tests can load this without the Next.js aliases.
 */
import os from "node:os";
import path from "node:path";

import { IDENTITY_HEADER } from "../../../amicable-embedded/server/http";
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_MB } from "../../../amicable-embedded/shared/platform";
import type { MeResponse } from "../../../amicable-embedded/shared/platformTypes";
import type { SiteRecord } from "../../sites/schemas.ts";
import { createOwnerGate, type OwnerContext } from "../account/gate.ts";
import { businessProfile, type PublicListing } from "../account/profile.ts";
import type { AccountSessions } from "../account/session.ts";
import type { AnalyticsStore } from "../analytics/store.ts";
import type { Mailer } from "../mail/mailer.ts";
import { assertBrowserOrigin, clientIp, HttpError } from "../sites/http.ts";
import { POLICIES, type Limiter } from "../sites/limits.ts";
import { ACCOUNT_COOKIE } from "../account/session.ts";
import { readCookie } from "../sites/session.ts";
import type { SiteStore } from "../sites/store.ts";
import { databaseUrl, readSavedJson, writeAtomic } from "../storage/files.ts";
import type { VoiceService } from "../voice/service.ts";
import type { VoiceItem } from "../../voice/types.ts";
import { VOICE_MAX_CHARS } from "../../voice/types.ts";
import { CALL_HEADER, callContext, createEngine, pendingCalls, type CallContext, type Engine } from "./engine.ts";
import { amicableBusinessId, amicableOwnerId, publicSlug } from "./ids.ts";
import { categoriesFor, profileFields, startingTools, type KnownBusiness } from "./profile.ts";

/** Documents may be up to MAX_UPLOAD_MB; the form around one adds a little. */
const MAX_BODY_BYTES = MAX_UPLOAD_BYTES + 256 * 1024;
const TICK_MS = 15_000;

/** Posts that may call a model. */
const AI_ROUTES = /\/(assistant(\/stream|\/greeting)?|briefing|write\/[a-z]+|insights\/advice|documents\/(generate|upload)|documents\/[^/]+\/(analyze|ask)|expenses\/suggest|conversations\/[^/]+\/draft-reply|listings\/[^/]+\/describe|amicable\/audit|agent(\/[^/]+\/turn)?)$/;

export interface AmicableDeps {
  store: SiteStore;
  sessions: AccountSessions;
  limiter: Limiter;
  analytics: AnalyticsStore;
  dataDir: string;
  /** Where the working copy goes; worked out from the environment when left out. */
  cacheDir?: string | undefined;
  /** Where spoken notes become drafts to approve. */
  voice?: Pick<VoiceService, "submit"> | undefined;
  claimReview: boolean;
  mailer: Mailer | null;
  /** The site's public address, for links in emails. */
  appUrl: string;
  /** What the directory says about a business. */
  listing?: ((businessId: string) => Promise<PublicListing & { categoryId: string | null }>) | undefined;
  log?: ((line: string) => void) | undefined;
}

/**
 * Where Amicable keeps its working copy (a SQLite cache and uploads being read).
 * Where saved data lives in the database, as on Vercel, the app's own folder is
 * read-only and only the temp folder can be written; the cache refills from the
 * saved copy, so losing it with the instance loses nothing.
 */
export function amicableCacheDir(dataDir: string, env: Record<string, string | undefined> = process.env): string {
  return databaseUrl(env) || env.VERCEL ? path.join(os.tmpdir(), "essex-amicable") : dataDir;
}

const notAvailable = () => new HttpError(404, "NOT_FOUND", "That isn’t available.");

/**
 * The path, as both this door and Amicable's router will read it. The router
 * decodes percent-encoding ("/%74eam" is "/team"), so an encoded path could step
 * around a rule or a limit judged here. Nothing real needs one: every part of an
 * Amicable address is plain letters, numbers, "-" and "_".
 */
function plainPath(req: Request): string {
  const { pathname } = new URL(req.url);
  if (pathname.includes("%")) throw notAvailable();
  return pathname;
}

/** Amicable's screens expect `{ error: "words" }`. */
function errorResponse(err: unknown, req?: Request): Response {
  // The visitor left before the answer was ready: nobody is waiting, and nothing went wrong.
  if (req?.signal.aborted) return new Response(null, { status: 499, headers: { "Cache-Control": "no-store" } });
  const known = err instanceof HttpError;
  if (!known) console.error("[amicable] unexpected error", (err as Error)?.name, (err as Error)?.message);
  return Response.json(
    { error: known ? err.message : "Something went wrong on our side. Please try again.", ...(known ? { code: err.code } : {}) },
    { status: known ? err.status : 500, headers: { "Cache-Control": "no-store", ...(known ? err.headers : {}) } },
  );
}

export function createAmicableService(deps: AmicableDeps) {
  const { store, sessions, limiter, analytics } = deps;
  const { resolve, audit } = createOwnerGate({
    area: "amicable",
    store,
    sessions,
    limiter,
    ipPolicy: POLICIES.amicableIp,
    // The workspace asks every few seconds; only refusals are worth a line each.
    log: (line) => {
      if (/event=(denied|rate_limited)/.test(line)) deps.log?.(line);
    },
  });

  let engine: Promise<Engine> | null = null;
  const started = () =>
    (engine ??= createEngine({ dataDir: deps.dataDir, cacheDir: deps.cacheDir ?? amicableCacheDir(deps.dataDir), mailer: deps.mailer, appUrl: deps.appUrl }).catch((err) => {
      engine = null;
      throw err;
    }));

  const slugFile = (slug: string) => path.join(deps.dataDir, "amicable", "slugs", `${slug}.json`);

  /** What we know about a business now: what its owner entered on their page, else the public listing. */
  async function known(record: SiteRecord): Promise<KnownBusiness> {
    const held = (await analytics.tenant(record.businessId).profile())!;
    const listing = deps.listing ? await deps.listing(record.businessId).catch(() => null) : null;
    const facts = await businessProfile({ store, listing: listing ? async () => listing : undefined }, record, held);
    return {
      name: facts.name,
      categoryId: listing?.categoryId ?? null,
      about: facts.about,
      address: facts.address,
      town: facts.town,
      phone: facts.phone,
      hours: facts.hours,
      services: facts.services,
      website: record.siteSlug && record.siteStatus === "published" ? `${deps.appUrl}/b/${record.siteSlug}` : record.websiteUrl,
    };
  }

  /** Keeps each profile field following our records until the owner changes it in Settings. */
  async function follow(amicable: Engine, id: string, record: SiteRecord): Promise<void> {
    const { platform } = amicable.services;
    const fresh = profileFields(await known(record)) as Record<string, unknown>;
    const row = amicable.db.prepare("SELECT value FROM business_settings WHERE business_id = ? AND key = 'essex.followed'").get(id) as { value: string } | undefined;
    const followed = row ? (JSON.parse(row.value) as Record<string, unknown>) : {};
    const business = platform.getBusiness(id) as unknown as Record<string, unknown>;
    const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    const patch: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(fresh)) {
      if (same(business[key], followed[key]) && !same(business[key], value) && value !== null) patch[key] = value;
      if (same(business[key], followed[key]) || same(business[key], value)) followed[key] = value;
    }
    if (Object.keys(patch).length) platform.updateBusiness(id, patch);
    const next = JSON.stringify(followed);
    if (next !== row?.value) {
      amicable.db.prepare("INSERT INTO business_settings (business_id, key, value) VALUES (?, 'essex.followed', ?) ON CONFLICT(business_id, key) DO UPDATE SET value = excluded.value").run(id, next);
    }
  }

  /** The owner's row and membership. Never saved: they're set afresh from the session. */
  function seatOwner(amicable: Engine, businessId: string, name: string): () => void {
    const userId = amicableOwnerId(businessId);
    const id = amicableBusinessId(businessId);
    return () => {
      const now = Date.now();
      // No real address: who the owner is stays with our own account records.
      amicable.db.prepare("INSERT OR IGNORE INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, '!', ?)").run(userId, `${userId}@owner.invalid`, name, now);
      amicable.db.prepare("UPDATE users SET name = ? WHERE id = ? AND name != ?").run(name, userId, name);
      if (amicable.db.prepare("SELECT 1 FROM businesses WHERE id = ?").get(id)) {
        amicable.db.prepare("INSERT OR IGNORE INTO memberships (user_id, business_id, role, created_at) VALUES (?, ?, 'owner', ?)").run(userId, id, now);
      }
    };
  }

  const creating = new Map<string, Promise<void>>();

  async function create(amicable: Engine, record: SiteRecord): Promise<void> {
    const { businessId } = record;
    const id = amicableBusinessId(businessId);
    const userId = amicableOwnerId(businessId);
    const facts = await known(record);
    const fields = profileFields(facts);
    const categories = categoriesFor(facts.categoryId);
    const slug = publicSlug(facts.name, businessId);
    const { platform } = amicable.services;
    const made = platform.createBusiness(userId, { ...fields, categories }, { id, slug });
    platform.chooseTools(id, startingTools(made.categories), "Essex Local");
    platform.setOnboarding(id, "done");
    // Remembered as they were saved, so a later change of ours is still recognised as ours to make.
    const followed = Object.fromEntries(["name", "description", "services", "address", "city", "phone", "website", "hours"].map((k) => [k, made[k as keyof typeof made]]));
    amicable.db.prepare("INSERT INTO business_settings (business_id, key, value) VALUES (?, 'essex.followed', ?)").run(id, JSON.stringify(followed));
    await writeAtomic(slugFile(made.slug), JSON.stringify({ businessId }));
    await amicable.persistence.save(businessId, id);
  }

  /** The signed-in owner's business, ready to work on. */
  async function open(context: OwnerContext) {
    const { record, session } = context;
    const { businessId } = record;
    // The same rule as the rest of the dashboard: data belongs to one claim, and a new claimant starts empty.
    await analytics.claim(businessId, record.claimedBy!.contactHash);
    const amicable = await started();
    const id = amicableBusinessId(businessId);
    const seat = seatOwner(amicable, businessId, session.name?.slice(0, 80) || "Owner");
    if ((await amicable.persistence.load(businessId, id, seat)) === "absent") {
      let making = creating.get(businessId);
      if (!making) {
        making = (async () => {
          seat();
          await create(amicable, record);
        })().finally(() => creating.delete(businessId));
        creating.set(businessId, making);
      }
      await making;
    }
    seat();
    return { amicable, id, userId: amicableOwnerId(businessId) };
  }

  const ticked = new Map<string, number>();
  /** Kitchen plans change as time passes, and there's no timer on a serverless host. */
  function tick(amicable: Engine, id: string): void {
    const now = Date.now();
    if (now - (ticked.get(id) ?? 0) < TICK_MS) return;
    ticked.set(id, now);
    try {
      if (amicable.db.prepare("SELECT 1 FROM orders WHERE business_id = ? AND status IN ('confirmed','scheduled','preparing','baking') LIMIT 1").get(id)) {
        amicable.services.orders(id).recompute("tick");
      }
    } catch (err) {
      console.warn("[amicable] kitchen tick failed:", (err as Error).message);
    }
  }

  async function bodyOf(req: Request): Promise<Buffer | undefined> {
    if (req.method === "GET" || req.method === "HEAD") return undefined;
    const tooBig = () => new HttpError(413, "PAYLOAD_TOO_LARGE", `That upload is too large (${MAX_UPLOAD_MB} MB max).`);
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) throw tooBig();
    const data = Buffer.from(await req.arrayBuffer());
    if (data.length > MAX_BODY_BYTES) throw tooBig();
    return data.length ? data : undefined;
  }

  /**
   * Hands the request to Amicable and streams its answer back, saving the
   * business if the request changed anything.
   */
  async function forward(
    req: Request,
    target: { amicable: Engine; id: string; businessId: string; userId: string | null; context: CallContext },
  ): Promise<Response> {
    const { amicable, id, businessId, userId, context } = target;
    const url = new URL(req.url);
    const headers: Record<string, string> = {};
    for (const name of ["content-type", "accept", "x-amicable-fresh"]) {
      const value = req.headers.get(name);
      if (value) headers[name] = value;
    }
    if (userId) headers[IDENTITY_HEADER] = userId;

    const changes = () => (amicable.db.prepare("SELECT total_changes() AS n").get() as { n: number }).n;
    let saved = changes();
    const keep = async () => {
      const now = changes();
      if (now === saved) return;
      saved = now;
      await amicable.persistence.save(businessId, id);
    };

    const payload = await bodyOf(req);
    const stop = new AbortController();
    req.signal.addEventListener("abort", () => stop.abort(), { once: true });
    tick(amicable, id);
    const call = crypto.randomUUID();
    headers[CALL_HEADER] = call;
    pendingCalls.set(call, context);
    let res: Awaited<ReturnType<typeof amicable.app.inject>>;
    try {
      res = await callContext.run(context, () =>
        amicable.app.inject({
          method: req.method as "GET",
          url: `${url.pathname}${url.search}`,
          headers,
          ...(payload ? { payload } : {}),
          remoteAddress: /^[0-9A-Fa-f.:]{2,45}$/.test(clientIp(req)) ? clientIp(req) : "127.0.0.1",
          payloadAsStream: true,
          signal: stop.signal,
        }),
      );
    } finally {
      // The handler has started by the time an answer begins, and has taken the context up.
      pendingCalls.delete(call);
    }

    const out = new Headers();
    for (const name of ["content-type", "content-disposition", "cache-control", "content-security-policy", "x-content-type-options", "retry-after"]) {
      const value = res.headers[name];
      if (value !== undefined) out.set(name, String(value));
    }
    if (!out.has("cache-control")) out.set("cache-control", "no-store");

    // What's already changed is saved now: a live stream may stay open for a long time.
    await keep();
    const source = res.stream();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        source.on("data", (chunk: Buffer) => controller.enqueue(new Uint8Array(chunk)));
        source.on("end", () => {
          // Saved before the answer is finished, so the next request sees it.
          keep()
            .catch((err) => console.error("[amicable] couldn't save:", (err as Error).message))
            .finally(() => controller.close());
        });
        source.on("error", (err) => {
          void keep().catch(() => undefined);
          if (!stop.signal.aborted) controller.error(err);
        });
      },
      cancel() {
        stop.abort();
        source.destroy();
      },
    });
    return new Response(res.statusCode === 204 || res.statusCode === 304 ? null : body, { status: res.statusCode, headers: out });
  }

  const sendAllowed = (businessId: string) => async () =>
    (await limiter.checkAsync(`amicable:send:${businessId}`, POLICIES.amicableSendBusiness)).ok &&
    (await limiter.checkAsync("amicable:send:all", POLICIES.amicableSendGlobal)).ok;

  const token = (req: Request) => readCookie(req.headers.get("cookie"), ACCOUNT_COOKIE);

  /** "Take a note": the same Voice Inbox, rules and limits as typing it there. */
  const noteTaker = (req: Request): CallContext["takeNote"] => {
    const { voice } = deps;
    if (!voice) return undefined;
    return async (words) => {
      try {
        const out = await voice.submit(token(req), { ip: clientIp(req) }, { transcript: words.slice(0, VOICE_MAX_CHARS), source: "speech" });
        if (out.outcome === "retry") return { ok: false, error: out.message };
        return { ok: true, question: out.entry.question, drafts: out.entry.items.map((i) => ({ kind: i.kind, title: i.title })) };
      } catch (err) {
        if (err instanceof HttpError) return { ok: false, error: err.message };
        throw err;
      }
    };
  };

  return {
    /**
     * Who is signed in, in the shape Amicable's screens expect: the business on
     * show first, then the owner's others to switch to. `essexId` is ours.
     */
    async me(req: Request): Promise<Response> {
      try {
        const context = await resolve(token(req), { ip: clientIp(req) }, "me", "amicableRead");
        const { amicable, id, userId } = await open(context);
        const before = (amicable.db.prepare("SELECT total_changes() AS n").get() as { n: number }).n;
        await follow(amicable, id, context.record);
        if ((amicable.db.prepare("SELECT total_changes() AS n").get() as { n: number }).n !== before) {
          await amicable.persistence.save(context.record.businessId, id);
        }
        const [current] = amicable.services.platform.businessesForUser(userId);
        const others = await Promise.all(
          context.records
            .filter((r) => r.businessId !== context.record.businessId)
            .map(async (r) => ({
              id: amicableBusinessId(r.businessId),
              essexId: r.businessId,
              name: (await analytics.tenant(r.businessId).profile())?.name || (await known(r).then((k) => k.name, () => "Another business")),
              slug: "",
              role: "owner" as const,
              categories: [],
              onboarding: "done" as const,
            })),
        );
        const body: MeResponse = {
          user: { id: userId, email: context.session.email, name: context.session.name || "there" },
          businesses: [{ ...current, essexId: context.record.businessId } as MeResponse["businesses"][number], ...others],
          lastBusinessId: id,
          aiAvailable: amicable.services.ai.available,
          googleSignIn: false,
        };
        return Response.json(body, { headers: { "Cache-Control": "no-store" } });
      } catch (err) {
        return errorResponse(err, req);
      }
    },

    /** Every /api/b/<business>/… request from a signed-in owner. */
    async owner(req: Request): Promise<Response> {
      try {
        const mutating = req.method !== "GET" && req.method !== "HEAD";
        if (mutating) assertBrowserOrigin(req);
        const caller = { ip: clientIp(req) };
        const context = await resolve(token(req), caller, mutating ? "change" : "read", mutating ? "amicableWrite" : "amicableRead");
        const { businessId } = context.record;
        const [, api, b, named, ...rest] = plainPath(req).split("/");
        if (api !== "api" || b !== "b" || named !== amicableBusinessId(businessId)) {
          audit("denied", context.session.contactHash.slice(0, 12), caller, "reason=other_business");
          throw notAvailable();
        }
        const route = `/${rest.join("/")}`;
        // Sharing a workspace with other people isn't offered: each business has one owner here.
        if (rest[0] === "team") throw notAvailable();
        if (mutating && AI_ROUTES.test(route)) {
          await limiter.enforceAsync([
            [`amicable:ai:${businessId}`, POLICIES.amicableAiBusiness],
            ["amicable:ai:all", POLICIES.amicableAiGlobal],
          ]);
        }
        if (mutating && route === "/tts") {
          await limiter.enforceAsync([
            [`amicable:speech:${businessId}`, POLICIES.amicableSpeechBusiness],
            ["amicable:speech:all", POLICIES.amicableSpeechGlobal],
          ]);
        }
        const { amicable, id, userId } = await open(context);
        return await forward(req, { amicable, id, businessId, userId, context: { replyTo: context.session.email, maySend: sendAllowed(businessId), takeNote: noteTaker(req) } });
      } catch (err) {
        return errorResponse(err, req);
      }
    },

    /**
     * An approved to-do or restock from the Voice Inbox becomes a task. Taking
     * the approval back (dismiss, restore, edit) removes it unless it's been done.
     */
    async followNote(req: Request, item: VoiceItem): Promise<void> {
      if (item.kind !== "todo" && item.kind !== "supply") return;
      const context = await resolve(token(req), { ip: clientIp(req) }, "note_task", "amicableWrite");
      const { businessId } = context.record;
      const { amicable, id } = await open(context);
      const source = `voice:${item.id}`;
      const held = amicable.db.prepare("SELECT id, status FROM tasks WHERE business_id = ? AND source = ?").get(id, source) as { id: string; status: string } | undefined;
      const workspace = amicable.services.workspace(id);
      if (item.status === "approved") {
        if (held) return;
        const priority = item.priority === "high" ? "high" : item.priority === "low" ? "low" : "normal";
        const task = workspace.createTask({ title: item.title, notes: item.text || null, priority, source });
        amicable.services.platform.logActivity(id, context.session.name || "Owner", "task", `Added from Voice Inbox: ${task.title}`, "/app/tasks");
      } else if (held?.status === "open") workspace.deleteTask(held.id);
      else return;
      await amicable.persistence.save(businessId, id);
    },

    /** Every /api/public/<address>/… request: a customer chatting, calling or ordering. */
    async visitor(req: Request): Promise<Response> {
      try {
        const mutating = req.method !== "GET" && req.method !== "HEAD";
        if (mutating) assertBrowserOrigin(req);
        const ip = clientIp(req);
        await limiter.enforceAsync([[`amicable:public:ip:${ip}`, POLICIES.amicablePublicIp]]);
        const [, api, pub, slug, ...rest] = plainPath(req).split("/");
        if (api !== "api" || pub !== "public" || !/^[a-z0-9_-]{1,80}$/.test(slug ?? "")) throw notAvailable();
        const index = (await readSavedJson(slugFile(slug))) as { businessId?: unknown } | null;
        const record = typeof index?.businessId === "string" ? await store.get(index.businessId).catch(() => null) : null;
        // Nothing public for a business nobody holds, or whose claim is still waiting to be checked.
        if (!record?.claimedBy || (deps.claimReview && !record.approvedAt)) throw notAvailable();
        const profile = await analytics.tenant(record.businessId).profile();
        if (profile?.owner !== record.claimedBy.contactHash) throw notAvailable();
        const amicable = await started();
        const { businessId } = record;
        const id = amicableBusinessId(businessId);
        const seat = seatOwner(amicable, businessId, "Owner");
        if ((await amicable.persistence.load(businessId, id, seat)) === "absent") throw notAvailable();
        seat();
        if (mutating && AI_ROUTES.test(`/${rest.join("/")}`)) {
          await limiter.enforceAsync([
            [`amicable:public:ai:${businessId}`, POLICIES.amicablePublicAiBusiness],
            ["amicable:ai:all", POLICIES.amicableAiGlobal],
          ]);
        }
        return await forward(req, { amicable, id, businessId, userId: null, context: { replyTo: null, maySend: sendAllowed(businessId) } });
      } catch (err) {
        return errorResponse(err, req);
      }
    },

    /** For tests and tidy shutdowns. */
    engine: started,
  };
}

export type AmicableService = ReturnType<typeof createAmicableService>;
