import { mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OFFER_RECHECK_MS, offerIdentity, publishedOffers } from "@/lib/server/offer-store";
import { getActiveOffers } from "@/lib/server/offers";
import type { OsmPlace } from "@/lib/server/places/osm-normalize";
import { makeOfferAgents } from "../scripts/lib/offer-agents";
import { makeOfferCrawler } from "../scripts/lib/offer-crawl";
import { publishOffers } from "../scripts/lib/offer-job";
import { scanBusinessOffers } from "../scripts/lib/offer-scan";

vi.mock("server-only", () => ({}));

const place: OsmPlace = {
  id: "osm-node-999", name: "Elm Bakery", address: "10 Elm Street, Montclair",
  fullAddress: "10 Elm Street, Montclair, NJ 07042", location: { lat: 40.8, lng: -74.2 },
  types: ["shop=bakery"], typeLabel: "Bakery", locality: "Montclair", towns: [],
  schedule: null, hoursText: null, phone: null, website: "https://elm-bakery.example/",
  mapsUrl: null, summary: null, isChain: false, searchText: "elm bakery",
};
const now = Date.parse("2026-12-02T17:00:00Z");
const openEnded = {
  title: "20% off pastries", description: "20% off pastries with ELM20 for first-time customers.",
  quote: "Get 20% off pastries with ELM20 for first-time customers.",
  code: "ELM20", eligibility: "first-time customers", locations: null,
  startsOn: null, startsText: null, endsOn: null, endsText: null,
};

function fixture(extra = "", homepageAddress = place.address) {
  const visited: string[] = [];
  const crawl = makeOfferCrawler(async (url, _, before) => {
    await before?.(url);
    visited.push(url.pathname);
    if (url.pathname === "/robots.txt") return { url, type: "text/plain", body: "User-agent: *\nDisallow: /private\n" };
    if (url.pathname === "/") return { url, type: "text/html", body: `<title>Elm Bakery</title><body>
      <h1>Elm Bakery</h1><p>${homepageAddress}</p><a href="/specials">Specials</a>
      <a href="/private">Private Offers</a><a href="https://other.example/deals">Other Deals</a></body>` };
    return { url, type: "text/html", body: `<body><p>${openEnded.quote}</p><p>${extra}</p></body>` };
  }, async () => {});
  return { crawl, visited };
}

const gemini = (value: unknown) => Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] } }] });
const decisions = (...publish: boolean[]) => ({ decisions: publish.map((yes, index) => ({ index, publish: yes })) });

/** The first reader proposes; the second approves each proposal unless told otherwise. */
function mockAgents(first: unknown[], verdict: unknown = decisions(...first.map(() => true))) {
  const request = vi.fn<typeof fetch>(async (_url, init) =>
    gemini(String(init?.body).includes("Another reader proposed") ? verdict : { offers: first }));
  return { agents: makeOfferAgents(4, request), request };
}

beforeEach(() => {
  vi.stubEnv("GEMINI_API_KEY", "");
  vi.stubEnv("GEMINI_API_KEY_2", "");
  for (let number = 3; number <= 20; number++) vi.stubEnv(`GEMINI_API_KEY_${number}`, "");
  vi.stubEnv("OPENROUTER_API_KEY", "");
  vi.stubEnv("GEMINI_OFFER_FREE_API_KEY", "test-gemini-key");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("scheduled offer scan", () => {
  it("verifies the same evidence in two Gemini calls, deduplicates and publishes an open-ended offer", async () => {
    const { crawl, visited } = fixture();
    const { agents, request } = mockAgents([openEnded, openEnded]);
    const result = await scanBusinessOffers(place, undefined, crawl, agents, now);
    expect(visited).toEqual(["/robots.txt", "/", "/specials"]);
    expect(request).toHaveBeenCalledTimes(2);
    const [first, second] = request.mock.calls.map(([url, init]) => {
      expect(new URL(String(url)).hostname).toBe("generativelanguage.googleapis.com");
      expect(new Headers(init?.headers).get("x-goog-api-key")).toBe("test-gemini-key");
      return JSON.parse(init?.body as string);
    });
    const seen = [first, second].map((body) => JSON.parse(body.contents[0].parts[0].text));
    expect(seen[0].today).toBe("Wednesday, December 2, 2026");
    expect(seen[1]).toMatchObject({ ...seen[0], proposed: [{ index: 0, code: "ELM20" }, { index: 1 }] });
    expect(first.systemInstruction.parts[0].text).toContain("Find explicit");
    expect(second.systemInstruction.parts[0].text).toContain("conflicting dates, location exclusions");
    expect(result.reviews).toEqual([
      { url: "https://elm-bakery.example/specials", outcome: "reviewed", extracted: 2, verified: 2 },
    ]);
    const folder = await mkdtemp(path.join(os.tmpdir(), "essex-offers-"));
    try {
      const file = path.join(folder, "offers.json");
      vi.stubEnv("OFFER_SCAN_STATE_PATH", file);
      await writeFile(file, JSON.stringify({ [place.id]: result.record }));
      vi.spyOn(Date, "now").mockReturnValue(now);
      const read = await getActiveOffers();
      expect(read(place)).toEqual([expect.objectContaining({
        title: openEnded.title, expiresAt: null, code: "ELM20", sourceUrl: "https://elm-bakery.example/specials",
        verifiedAt: new Date(now).toISOString(),
      })]);
      expect(read({ ...place, fullAddress: "11 Elm Street" })).toEqual([]);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it("uses OpenRouter for both offer verification calls with only an OpenRouter key", async () => {
    vi.stubEnv("GEMINI_OFFER_FREE_API_KEY", "");
    vi.stubEnv("OPENROUTER_API_KEY", "test-openrouter-key");
    const { crawl } = fixture();
    const request = vi.fn<typeof fetch>(async (url, init) => {
      expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test-openrouter-key");
      expect(JSON.parse(String(init?.body))).toMatchObject({
        model: "openrouter/free",
        response_format: { type: "json_object" },
      });
      const checking = String(init?.body).includes("Another reader proposed");
      return Response.json({ choices: [{ message: { content: JSON.stringify(checking ? decisions(true) : { offers: [openEnded] }) } }] });
    });
    const agents = makeOfferAgents(2, request);
    const result = await scanBusinessOffers(place, undefined, crawl, agents, now);
    expect(publishedOffers(result.record, offerIdentity(place), now)).toHaveLength(1);
    expect(request).toHaveBeenCalledTimes(2);
    expect(agents.remaining()).toBe(0);
  });

  it("moves to the next Gemini key, and counts that call too, when one is limited", async () => {
    vi.stubEnv("GEMINI_OFFER_FREE_API_KEY", "");
    vi.stubEnv("GEMINI_API_KEY", "first-key");
    vi.stubEnv("GEMINI_API_KEY_2", "second-key");
    const used: string[] = [];
    const request = vi.fn<typeof fetch>(async (_url, init) => {
      const key = new Headers(init?.headers).get("x-goog-api-key")!;
      used.push(key);
      if (key === "first-key") return new Response(null, { status: 429 });
      return Response.json({ candidates: [{ content: { parts: [{ text: '{"offers":[]}' }] } }] });
    });
    const agents = makeOfferAgents(4, request);
    await expect(agents.generate("extract", "find", "page")).resolves.toBe('{"offers":[]}');
    expect(used).toEqual(["first-key", "second-key"]);
    expect(agents.remaining()).toBe(2);
  });

  it("stops asking OpenRouter once its allowance is used up", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-openrouter-key");
    const hosts: string[] = [];
    const agents = makeOfferAgents(8, async (url) => {
      hosts.push(new URL(String(url)).hostname.split(".")[0]!);
      return String(url).includes("openrouter") ? new Response(null, { status: 429 }) : gemini({ offers: [] });
    });
    await agents.generate("extract", "find", "page");
    await agents.generate("extract", "find", "page");
    expect(hosts).toEqual(["openrouter", "generativelanguage", "generativelanguage"]);
    expect(agents.remaining()).toBe(5);
  });

  it("does not try every Gemini key for a failure that is not the key's", async () => {
    vi.stubEnv("GEMINI_OFFER_FREE_API_KEY", "");
    vi.stubEnv("GEMINI_API_KEY", "first-key");
    vi.stubEnv("GEMINI_API_KEY_2", "second-key");
    vi.stubEnv("GEMINI_API_KEY_12", "twelfth-key");
    const request = vi.fn<typeof fetch>(async () => new Response(null, { status: 503 }));
    const agents = makeOfferAgents(8, request);
    await expect(agents.generate("verify", "check", "page")).rejects.toThrow("503");
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("publishes only what the checker approves and what the page backs up", async () => {
    const wrong = { ...openEnded, locations: "89 Main Street, Newark",
      quote: `${openEnded.quote} Valid at 89 Main Street, Newark only.` };
    const { crawl } = fixture(wrong.quote);
    for (const [first, verdict] of [
      [[openEnded], decisions(false)],
      [[openEnded], { decisions: [] }],
      [[openEnded], { decisions: [{ index: 0, publish: "yes" }, { index: 7, publish: true }] }],
      [[{ ...openEnded, code: "FAKE15" }], decisions(true)],
      [[wrong], decisions(true)],
    ] as const) {
      const { agents } = mockAgents([...first], verdict);
      const result = await scanBusinessOffers(place, undefined, crawl, agents, now);
      expect(publishedOffers(result.record, offerIdentity(place), now)).toEqual([]);
    }
    const unverified = await scanBusinessOffers(place, undefined, fixture("20% off", "22 Oak Road, Newark").crawl, null, now);
    expect(unverified.status).toBe("unverified");
  });

  it("keeps an offer through the published end date in New Jersey and suppresses expired offers", async () => {
    const expired = { ...openEnded, quote: `${openEnded.quote} Ends December 1, 2026.`,
      endsOn: "2026-12-01", endsText: "December 1, 2026" };
    const valid = { ...openEnded, quote: `${openEnded.quote} Ends December 2, 2026.`,
      endsOn: "2026-12-02", endsText: "December 2, 2026" };
    const { agents } = mockAgents([expired, valid], decisions(true));
    const result = await scanBusinessOffers(place, undefined, fixture(`${expired.quote} ${valid.quote}`).crawl, agents, now);
    expect(publishedOffers(result.record, offerIdentity(place), now)).toEqual([
      expect.objectContaining({ expiresAt: "2026-12-03T05:00:00.000Z" }),
    ]);
    expect(publishedOffers(result.record, offerIdentity(place), Date.parse("2026-12-03T05:00:00Z"))).toEqual([]);
  });

  it("retains a prior result during an outage until its verification expires", async () => {
    const { agents } = mockAgents([openEnded]);
    const initial = await scanBusinessOffers(place, undefined, fixture().crawl, agents, now);
    const retry = await scanBusinessOffers(place, initial.record, async () => { throw new Error("503"); }, agents, now + 1000);
    expect(retry.status).toBe("retry");
    expect(publishedOffers(retry.record, offerIdentity(place), now + 1000)).toHaveLength(1);
    expect(publishedOffers(retry.record, offerIdentity(place), now + OFFER_RECHECK_MS)).toEqual([]);
  });

  it("reuses unchanged evidence and does not spend a partial model budget", async () => {
    const { agents, request } = mockAgents([openEnded]);
    const { crawl } = fixture();
    const initial = await scanBusinessOffers(place, undefined, crawl, agents, now);
    await scanBusinessOffers(place, initial.record, crawl, agents, now + 1000);
    expect(request).toHaveBeenCalledTimes(2);
    const exhausted = { ...agents, remaining: () => 1 };
    const retry = await scanBusinessOffers(place, undefined, crawl, exhausted, now);
    expect(retry.status).toBe("retry");
    expect(retry.reviews).toEqual([{ url: "https://elm-bakery.example/specials", outcome: "deferred" }]);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("keeps verified work when the provider fails and resumes with unreviewed pages", async () => {
    const pages = ["specials", "promotions"].map((path) => ({ url: `${place.website}${path}`, text: openEnded.quote }));
    const crawl = async () => ({ verified: true, pages, failed: [] });
    const firstRun = mockAgents([openEnded]);
    firstRun.request.mockImplementationOnce(async () => gemini({ offers: [openEnded] }))
      .mockImplementationOnce(async () => gemini(decisions(true)))
      .mockImplementation(async () => new Response(null, { status: 503 }));
    const partial = await scanBusinessOffers(place, undefined, crawl, firstRun.agents, now);
    expect(partial.status).toBe("model-error");
    expect(partial.reviews.map(({ outcome }) => outcome)).toEqual(["reviewed", "model-error"]);
    expect(publishedOffers(partial.record, offerIdentity(place), now)).toHaveLength(1);

    const secondRun = mockAgents([openEnded]);
    const completed = await scanBusinessOffers(place, partial.record, crawl, secondRun.agents, now + 1000);
    expect(completed.status).toBe("verified");
    expect(completed.reviews.map(({ outcome }) => outcome)).toEqual(["cached", "reviewed"]);
    expect(secondRun.request).toHaveBeenCalledTimes(2);
  });

  it("publishes website evidence to the live reader and preserves the daily quota across runs", async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), "essex-offer-job-"));
    try {
      const file = path.join(folder, "offers.json");
      vi.stubEnv("OFFER_SCAN_STATE_PATH", file);
      vi.stubEnv("OPENROUTER_API_KEY", "test-openrouter-key");
      const request = vi.fn<typeof fetch>()
        .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: JSON.stringify({ offers: [openEnded] }) } }] }))
        .mockResolvedValueOnce(gemini(decisions(true)));
      const deps = { crawl: fixture().crawl, createAgents: (budget: number, _: typeof fetch | undefined, reserve?: () => Promise<void>) =>
        makeOfferAgents(budget, request, reserve) };
      const options = { places: [place], placeId: place.id, limit: 1, budget: 4, dailyLimit: 2 };
      expect(await publishOffers(options, deps)).toMatchObject({ status: "complete", offers: 1, modelCalls: 2 });
      expect(request.mock.calls.map(([url]) => new URL(String(url)).hostname)).toEqual(["openrouter.ai", "generativelanguage.googleapis.com"]);
      const read = await getActiveOffers();
      expect(read(place)).toEqual([expect.objectContaining({ sourceUrl: "https://elm-bakery.example/specials" })]);
      expect(JSON.parse(await readFile(`${file}.usage`, "utf8"))).toMatchObject({ calls: 2 });
      expect(await publishOffers(options, deps)).toEqual({ status: "quota" });
      expect(request).toHaveBeenCalledTimes(2);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it("recognises a business's own site by a short address, a contact page or structured data, even without a robots file", async () => {
    const long = { ...place, address: "10 South Elm Street, Montclair" };
    const site = (home: string, contact = "") => makeOfferCrawler(async (url, _, before) => {
      await before?.(url);
      if (url.pathname === "/robots.txt") return { url, type: "text/html", body: "<html><body>Not found</body></html>" };
      if (url.pathname === "/contact") return { url, type: "text/html", body: `<body>${contact}</body>` };
      return { url, type: "text/html", body: `<title>Elm Bakery</title><body>${home}<a href="/contact">Contact</a><p>${openEnded.quote}</p></body>` };
    }, async () => {});
    const home = new URL(place.website!);
    expect((await site("<p>10 S Elm St</p>")(long, home)).verified).toBe(true);
    expect((await site("", "<p>Find us at 10 S. Elm St.</p>")(long, home)).verified).toBe(true);
    expect((await site('<script type="application/ld+json">{"streetAddress":"10 South Elm Street"}</script>')(long, home)).verified).toBe(true);
    expect((await site("<p>22 Oak Road</p>", "<p>24 Oak Road</p>")(long, home)).verified).toBe(false);
    expect((await site("<p>110 S Elm St and 10 S Elm Stadium</p>")(long, home)).verified).toBe(false);
  });

  it("gives up on a run only after several unreadable replies in a row", async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), "essex-offer-errors-"));
    try {
      vi.stubEnv("OFFER_SCAN_STATE_PATH", path.join(folder, "offers.json"));
      const places = Array.from({ length: 5 }, (_, i) => ({ ...place, id: `osm-node-${i}` }));
      const deps = { crawl: async () => ({ verified: true, pages: [{ url: `${place.website}specials`, text: openEnded.quote }], failed: [] }),
        createAgents: (budget: number) => makeOfferAgents(budget, async () => gemini({ nonsense: true })) };
      expect(await publishOffers({ places, limit: 5, budget: 20, dailyLimit: 20 }, deps)).toMatchObject({ status: "model-error", checked: { "model-error": 3 } });
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it("waits for a running scan but clears the lock left by a stopped one", async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), "essex-offer-lock-"));
    try {
      const file = path.join(folder, "offers.json");
      vi.stubEnv("OFFER_SCAN_STATE_PATH", file);
      const deps = { crawl: fixture().crawl, createAgents: () => mockAgents([openEnded]).agents };
      const options = { places: [place], limit: 1, budget: 4, dailyLimit: 4 };
      await writeFile(`${file}.lock`, "");
      expect(await publishOffers(options, deps)).toEqual({ status: "busy" });
      const old = new Date(Date.now() - 60 * 60_000);
      await utimes(`${file}.lock`, old, old);
      expect(await publishOffers(options, deps)).toMatchObject({ status: "complete", offers: 1 });
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});
