/**
 * Offers on a serverless host: the published findings show at once, new findings are
 * kept in the database, offers still showing are renewed daily, and an offer that
 * speaks of another month is not shown.
 */
import { createHash } from "node:crypto";
import { mkdtemp, readFile as diskRead, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/places/osm", () => ({ getDataset: vi.fn(async () => ({ places: [] })) }));

import { GET } from "@/app/api/cron/offers/route";
import { namesAnotherMonth, offerIdentity, offerScanPath, OFFER_RECHECK_MS, readOfferState, type OfferScanRecord, type OfferScanState } from "@/lib/server/offer-store";
import { getActiveOffers } from "@/lib/server/offers";
import { DAILY_COOLDOWN_MS, runDailyOffers } from "@/lib/server/offer-daily";
import type { OsmPlace } from "@/lib/server/places/osm-normalize";
import { readFile, writeAtomic } from "@/lib/server/storage/files";
import { offerQueue, publishOffers } from "../scripts/lib/offer-job";
import { scanBusinessOffers } from "../scripts/lib/offer-scan";
import { startNeonStandIn } from "./helpers/neon-stand-in.mjs";

let neon: Awaited<ReturnType<typeof startNeonStandIn>>;
let root: string;

beforeAll(async () => {
  neon = await startNeonStandIn();
});
afterAll(async () => {
  await neon.close();
});
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "essex-offers-db-"));
  await neon.db.query("DROP TABLE IF EXISTS essex_files");
  for (const [name, value] of Object.entries({ ...neon.env(), SITES_DATA_DIR: root })) vi.stubEnv(name, value);
  vi.stubEnv("OFFER_SCAN_STATE_PATH", "");
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-06T15:00:00Z") });
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

const placeFor = (id: string, identity: string): OsmPlace => {
  const [name, fullAddress, website] = JSON.parse(identity) as [string, string, string | null];
  return { id, name, address: fullAddress, fullAddress, website, isChain: false } as OsmPlace;
};

async function published(): Promise<{ state: OfferScanState; id: string; record: OfferScanRecord }> {
  const state = JSON.parse(await diskRead(path.join(process.cwd(), "data", "snapshot", "offers.json"), "utf8")) as OfferScanState;
  const [id, record] = Object.entries(state).find(([, r]) => JSON.parse(r.identity)[0] === "Golden River")!;
  return { state, id, record };
}

describe("offers published with the app", () => {
  it("shows them on a host whose database is still empty", async () => {
    const { id, record } = await published();
    const offers = (await getActiveOffers())(placeFor(id, record.identity));
    expect(offers.map((o) => o.title)).toEqual(["Free Pork Egg Roll for ordering over $25"]);
  });

  it("lets a later check replace them business by business", async () => {
    const { id, record, state } = await published();
    await writeAtomic(offerScanPath(), JSON.stringify({ [id]: { ...record, pages: {} } }));
    const offers = await getActiveOffers();
    expect(offers(placeFor(id, record.identity))).toEqual([]);
    // Another business still shows what was published.
    const [otherId, other] = Object.entries(state).find(([key, r]) => key !== id && JSON.parse(r.identity)[0] === "Java Love")!;
    expect(offers(placeFor(otherId, other.identity))).toHaveLength(1);
  });

  it("keeps new findings in the database, not on the serverless disk", async () => {
    const { id, record } = await published();
    await writeAtomic(offerScanPath(), JSON.stringify({ [id]: record }));
    expect(offerScanPath()).toBe(path.join(root, "offers", "found-2.json"));
    expect(Object.keys(await readOfferState())).toContain(id);
    expect((await neon.db.query("SELECT path FROM essex_files")).rows).toEqual([{ path: "offers/found-2.json" }]);
    expect(await readFile(offerScanPath(), "utf8")).toContain(id);
  });

  it("does not mix them into a state file chosen by hand", async () => {
    vi.stubEnv("OFFER_SCAN_STATE_PATH", path.join(root, "mine.json"));
    expect(await readOfferState()).toEqual({});
  });
});

describe("old offers", () => {
  const offer = (text: string) => ({ title: text, description: text, quote: text });
  const december = Date.parse("2026-12-06T15:00:00Z");

  it("hides an open-ended offer that names only another month", () => {
    expect(namesAnotherMonth(offer("All November Long 20% off Bloom"), december)).toBe(true);
    expect(namesAnotherMonth(offer("Catering special for the month of April"), december)).toBe(true);
  });

  it("keeps offers that name this month, next month, or no month", () => {
    expect(namesAnotherMonth(offer("20% off all December"), december)).toBe(false);
    expect(namesAnotherMonth(offer("Starts January 2"), december)).toBe(false);
    expect(namesAnotherMonth(offer("10% off for seniors"), december)).toBe(false);
    expect(namesAnotherMonth(offer("Free pastry, may apply"), december)).toBe(false);
  });
});

describe("renewing offers", () => {
  const place = (id: string) => ({ id, name: id, fullAddress: "1 Elm", website: "https://x.example/" }) as OsmPlace;
  const now = Date.now();
  const record = (p: OsmPlace, verifiedUntil: number, nextScan: number): OfferScanRecord => ({
    identity: offerIdentity(p), nextScan,
    pages: { "https://x.example/": { digest: "d", offers: [{ title: "10% off", description: "10% off", expiresAt: null, startsAt: null, quote: "10% off", sourceUrl: "https://x.example/", verifiedUntil }] } },
  });

  it("revisits a business whose offers are running out, even before it is due", () => {
    const [a, b] = [place("a"), place("b")];
    const state = { a: record(a, now + 20 * 3_600_000, now + 40 * 3_600_000), b: record(b, now + 100 * 3_600_000, now + 40 * 3_600_000) };
    const queue = (renewWithin?: number) => offerQueue([a, b], state, { limit: 10, dueOnly: true, renewWithin }, now).map((p) => p.id);
    expect(queue()).toEqual([]);
    // Only "a" has less than three days left; "b" was verified recently.
    expect(queue(OFFER_RECHECK_MS)).toEqual(["a"]);
  });
});

describe("renewing while the AI is unavailable", () => {
  const digest = (text: string) => createHash("sha256").update("offer-verification-v4\0").update(text).digest("hex");
  const place = (id: string) => ({ id, name: id, fullAddress: "1 Elm", website: "https://x.example/", isChain: false }) as OsmPlace;

  it("still renews the businesses whose pages haven't changed", async () => {
    const now = Date.now();
    const ids = ["a", "b", "c", "d"];
    const state: OfferScanState = {};
    for (const [index, id] of ids.entries()) {
      const p = place(id);
      state[id] = {
        identity: offerIdentity(p), nextScan: now + 40 * 3_600_000 + index,
        pages: { "https://x.example/": { digest: digest(`page of ${id}`), offers: [{
          title: "10% off", description: "10% off", expiresAt: null, startsAt: null, quote: "10% off", sourceUrl: "https://x.example/", verifiedUntil: now + 20 * 3_600_000 }] } },
      };
    }
    await writeAtomic(offerScanPath(), JSON.stringify(state));
    // Three pages have changed and need a model, which is down; the fourth is as it was.
    const crawl = vi.fn(async (p: OsmPlace) => ({ verified: true, failed: [], pages: [{ url: "https://x.example/", text: p.id === "d" ? "page of d" : `10% off, new page of ${p.id}` }] }));
    const createAgents = (budget: number) => ({ remaining: () => budget, generate: async () => { throw new Error("down"); } });
    const result = await publishOffers(
      { places: ids.map(place), limit: 10, budget: 10, dailyLimit: 10, renewWithin: OFFER_RECHECK_MS },
      { crawl: crawl as never, createAgents: createAgents as never },
    );
    expect(result).toMatchObject({ status: "model-error", deferredBusinesses: 0 });
    expect(crawl).toHaveBeenCalledTimes(4);
    const saved = JSON.parse(await readFile(offerScanPath(), "utf8")) as OfferScanState;
    expect(saved.d.pages["https://x.example/"].offers[0].verifiedUntil).toBe(now + OFFER_RECHECK_MS);
    expect(saved.a.pages["https://x.example/"].offers[0].verifiedUntil).toBe(now + 20 * 3_600_000);
  });
});

describe("a model that finds nothing on a changed page", () => {
  const place = { id: "a", name: "a", fullAddress: "1 Elm", website: "https://x.example/", isChain: false } as OsmPlace;
  const url = "https://x.example/";
  const now = Date.now();
  const stored = { title: "10% off for students", description: "10% off for students", expiresAt: null, startsAt: null, quote: "10% off for students", sourceUrl: url, verifiedUntil: now + 30 * 3_600_000 };
  const previous: OfferScanRecord = { identity: offerIdentity(place), nextScan: 0, pages: { [url]: { digest: "old", offers: [stored] } } };
  const agents = { remaining: () => 10, generate: async () => JSON.stringify({ offers: [] }) };
  const crawl = (text: string) => async () => ({ verified: true, failed: [], pages: [{ url, text }] });

  it("keeps a deal whose words are still on the page, and reads the page again next time", async () => {
    const { record } = await scanBusinessOffers(place, previous, crawl("A new banner. 10% off for students. Hours."), agents as never, now);
    expect(record.pages[url]).toEqual({ digest: "old", offers: [stored] });
  });

  it("drops it once its words are gone from the page", async () => {
    const { record } = await scanBusinessOffers(place, previous, crawl("A new banner. Hours."), agents as never, now);
    expect(record.pages[url].offers).toEqual([]);
    expect(record.pages[url].digest).not.toBe("old");
  });

  it("lets it lapse: a deal past its verification is not kept", async () => {
    const lapsed = { ...previous, pages: { [url]: { digest: "old", offers: [{ ...stored, verifiedUntil: now - 1 }] } } };
    const { record } = await scanBusinessOffers(place, lapsed, crawl("10% off for students."), agents as never, now);
    expect(record.pages[url].offers).toEqual([]);
  });
});

describe("the daily check", () => {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const publish = vi.fn(async (_options: unknown) => ({ status: "complete" as const, checked: {}, offers: 0, deferredBusinesses: 0, modelCalls: 0 }));
  beforeEach(() => publish.mockClear());

  it("runs, then waits before running again", async () => {
    expect(await runDailyOffers(publish as never, Date.now())).toMatchObject({ status: "complete" });
    expect(await runDailyOffers(publish as never, Date.now() + DAILY_COOLDOWN_MS - 1)).toEqual({ status: "recent" });
    expect(await runDailyOffers(publish as never, Date.now() + DAILY_COOLDOWN_MS + 1)).toMatchObject({ status: "complete" });
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish.mock.calls[0][0]).toMatchObject({ renewWithin: OFFER_RECHECK_MS, deadline: Date.now() + 200_000 });
  });

  it("is not an address at all away from a database", async () => {
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("POSTGRES_URL", "");
    expect((await GET(new Request("https://x.example/api/cron/offers"))).status).toBe(404);
  });

  it("answers only Vercel Cron when CRON_SECRET is set", async () => {
    vi.stubEnv("CRON_SECRET", "a-long-test-secret");
    expect((await GET(new Request("https://x.example/api/cron/offers"))).status).toBe(401);
    expect((await GET(new Request("https://x.example/api/cron/offers", { headers: { authorization: "Bearer wrong" } }))).status).toBe(401);
  });
});
