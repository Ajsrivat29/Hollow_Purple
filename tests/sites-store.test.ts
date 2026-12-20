import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { loadServerEnv } from "@/lib/server/env";
import { createSiteStore, SiteStoreError, type SiteStore } from "@/lib/server/sites/store";
import { makeSlug, siteFieldsFor, slugify, withSite } from "@/lib/sites/overlay";
import {
  canTransition,
  emptySiteRecord,
  intakeFactsSchema,
  siteDraftSchema,
  siteRecordSchema,
  type SiteRecord,
} from "@/lib/sites/schemas";

let dir: string;
let store: SiteStore;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "essex-sites-"));
  store = createSiteStore(dir);
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const claimed = (r: SiteRecord): SiteRecord => ({
  ...r,
  siteStatus: "claimed",
  claimVerifiedAt: "2026-12-01T00:00:00.000Z",
  claimedBy: { channel: "email", masked: "o***@example.com", contactHash: "a".repeat(64), matchesRecord: false },
});

describe("site status rules", () => {
  it("allows the intended moves", () => {
    expect(canTransition("none", "claimed")).toBe(true);
    expect(canTransition("none", "draft")).toBe(true);
    expect(canTransition("draft", "claimed")).toBe(true);
    expect(canTransition("claimed", "published")).toBe(true);
    expect(canTransition("published", "taken_down")).toBe(true);
    expect(canTransition("taken_down", "claimed")).toBe(true);
  });

  it("blocks moves that skip verification or revive a take-down", () => {
    expect(canTransition("none", "published")).toBe(false);
    expect(canTransition("draft", "published")).toBe(false);
    expect(canTransition("taken_down", "published")).toBe(false);
  });
});

describe("site store", () => {
  it("returns null for a business with no site", async () => {
    expect(await store.get("osm-node-1")).toBeNull();
  });

  it("stores a record and reads it back, through the index too", async () => {
    await store.update("osm-node-1", claimed);
    const record = await store.get("osm-node-1");
    expect(record?.siteStatus).toBe("claimed");
    expect((await store.getMany(["osm-node-1", "osm-node-2"])).size).toBe(1);
    expect((await store.list()).length).toBe(1);
  });

  it("refuses illegal status moves", async () => {
    await expect(store.update("osm-node-1", (r) => ({ ...r, siteStatus: "published" }))).rejects.toMatchObject({
      code: "BAD_TRANSITION",
    });
    expect(await store.get("osm-node-1")).toBeNull();
  });

  it("rejects ids that are not safe file names", async () => {
    for (const bad of ["../etc/passwd", "a/b", "", "x".repeat(200), "has space"]) {
      await expect(store.get(bad)).rejects.toBeInstanceOf(SiteStoreError);
    }
  });

  it("keeps slugs unique across businesses", async () => {
    const withSlug = (slug: string) => (r: SiteRecord) => ({ ...claimed(r), siteSlug: slug });
    await store.update("biz-a", withSlug("pizza-abcd"));
    await expect(store.update("biz-b", withSlug("pizza-abcd"))).rejects.toMatchObject({ code: "SLUG_TAKEN" });
    await store.update("biz-a", withSlug("pizza-abcd")); // the owner can keep its own
    expect((await store.getBySlug("pizza-abcd"))?.businessId).toBe("biz-a");
    expect(await store.getBySlug("../nope")).toBeNull();
  });

  it("serialises concurrent updates to one business", async () => {
    await store.update("biz-a", claimed);
    await Promise.all(
      Array.from({ length: 20 }, () =>
        store.update("biz-a", (r) => ({ ...r, takenDownReason: null, optOut: r.optOut, createdAt: r.createdAt })),
      ),
    );
    expect((await store.get("biz-a"))?.siteStatus).toBe("claimed");
  });

  it("writes atomically and leaves no temp files", async () => {
    await store.update("biz-a", claimed);
    await store.putHtml("pizza-abcd", "<!doctype html><title>x</title>");
    const { readdir } = await import("node:fs/promises");
    for (const sub of ["records", "html"]) {
      expect((await readdir(path.join(dir, sub))).filter((f) => f.endsWith(".tmp"))).toEqual([]);
    }
    expect(await store.getHtml("pizza-abcd")).toContain("<title>x</title>");
    await store.removeHtml("pizza-abcd");
    expect(await store.getHtml("pizza-abcd")).toBeNull();
  });

  it("ignores a damaged record file instead of failing", async () => {
    await mkdir(path.join(dir, "records"), { recursive: true });
    await writeFile(path.join(dir, "records", "broken.json"), "{not json");
    await store.update("good", claimed);
    expect((await store.list()).map((r) => r.businessId)).toEqual(["good"]);
  });

  it("stores photos under a content hash and never serves traversal names", async () => {
    const id = await store.putAsset("biz-a", Buffer.from("fake image"), "png");
    expect(id).toMatch(/^[a-f0-9]{32}\.png$/);
    expect((await store.getAsset("biz-a", id))?.toString()).toBe("fake image");
    expect(await store.getAsset("biz-a", "../../records/biz-a.json")).toBeNull();
    expect(await store.getAsset("biz-b", id)).toBeNull();
  });

  it("round-trips a draft and treats a corrupt draft as missing", async () => {
    const facts = intakeFactsSchema.parse({ businessName: "Joe's", category: "restaurant" });
    const draft = siteDraftSchema.parse({
      version: 1,
      facts,
      copy: { heroHeadline: "Hi", metaDescription: "A place" },
      generatedAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
    });
    await store.putDraft("biz-a", draft);
    expect((await store.getDraft("biz-a"))?.facts.businessName).toBe("Joe's");
    await writeFile(path.join(dir, "drafts", "biz-a.json"), "garbage");
    expect(await store.getDraft("biz-a")).toBeNull();
    expect(existsSync(path.join(dir, "drafts"))).toBe(true);
  });
});

describe("overlay on existing business data", () => {
  const business = { id: "osm-node-1", name: "Joe's", website: "https://joes.example" as string | null };

  it("leaves a business untouched when it has no site, apart from the one flag", () => {
    const out = withSite(business, null);
    expect(out).toEqual({ ...business, canOfferSiteCreation: false }); // it has its own website
    expect(business).toEqual({ id: "osm-node-1", name: "Joe's", website: "https://joes.example" });
    expect(withSite({ ...business, website: null }, null).canOfferSiteCreation).toBe(true);
    expect(withSite({ id: "not a usable id", website: null }, null).canOfferSiteCreation).toBe(false);
  });

  it("replaces the website only when published", () => {
    const published = { ...claimed(emptySiteRecord("osm-node-1")), siteStatus: "published" as const, siteSlug: "joes-ab12" };
    expect(withSite(business, published).website).toBe("/b/joes-ab12");
    const draft = { ...emptySiteRecord("osm-node-1"), siteStatus: "draft" as const, siteSlug: "joes-ab12" };
    expect(withSite(business, draft).website).toBe("https://joes.example");
    const down = { ...emptySiteRecord("osm-node-1"), siteStatus: "taken_down" as const, siteSlug: "joes-ab12" };
    expect(withSite(business, down).website).toBe("https://joes.example");
  });

  it("exposes the spec's field names", () => {
    expect(Object.keys(siteFieldsFor(null)).sort()).toEqual(
      ["claimVerifiedAt", "claimedBy", "optOut", "siteHtmlPath", "siteSlug", "siteStatus", "websiteUrl"].sort(),
    );
  });

  it("does not disturb the real dataset: every record still parses and overlays cleanly", async () => {
    const file = path.join(process.cwd(), "data", "businesses.json");
    if (!existsSync(file)) return;
    const rows = JSON.parse(await readFile(file, "utf8")) as { id: string; website: string | null }[];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows.slice(0, 500)) {
      const out = withSite(row, null);
      expect(out.website).toBe(row.website);
      expect(out.id).toBe(row.id);
    }
  });
});

describe("slugs", () => {
  it("makes readable, safe slugs", () => {
    expect(slugify("Joe's Pizza & Subs!")).toBe("joes-pizza-and-subs");
    expect(slugify("Café Münch")).toBe("cafe-munch");
    expect(slugify("!!!")).toBe("business");
    expect(slugify("x".repeat(100)).length).toBeLessThanOrEqual(40);
  });

  it("adds a suffix and avoids taken slugs", () => {
    const taken = new Set<string>();
    const first = makeSlug("Joe's", (s) => taken.has(s), () => 0.1);
    expect(first).toMatch(/^joes-[a-z0-9]{4}$/);
    taken.add(first);
    expect(makeSlug("Joe's", (s) => taken.has(s), (() => { let n = 0; return () => (n++ === 0 ? 0.1 : 0.7); })())).not.toBe(first);
  });
});

describe("records and environment", () => {
  it("validates records strictly", () => {
    expect(siteRecordSchema.safeParse(emptySiteRecord("ok-id")).success).toBe(true);
    expect(siteRecordSchema.safeParse({ ...emptySiteRecord("ok-id"), siteStatus: "bogus" }).success).toBe(false);
    expect(siteRecordSchema.safeParse({ ...emptySiteRecord("../x") }).success).toBe(false);
  });

  it("validates env by name only and never echoes secret values", () => {
    const bad = loadServerEnv({ GROQ_API_KEY: "zq7leak", GEMINI_API_KEY: "zq8leak has spaces in it" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      const text = bad.problems.join("\n");
      expect(text).toContain("GROQ_API_KEY");
      expect(text).toContain("GEMINI_API_KEY");
      expect(text).not.toContain("zq7leak");
      expect(text).not.toContain("zq8leak");
    }
    const ok = loadServerEnv({ GROQ_API_KEY: "g".repeat(30), GEMINI_API_KEY: "" });
    expect(ok.ok && ok.env.groqKey).toBe("g".repeat(30));
    expect(ok.ok && ok.env.geminiKey).toBeUndefined();
  });

  it("refuses unsafe production settings", () => {
    expect(loadServerEnv({ NODE_ENV: "production", OTP_DEV_ECHO: "1", SESSION_SECRET: "s".repeat(40) }).ok).toBe(false);
    expect(loadServerEnv({ NODE_ENV: "production" }).ok).toBe(false);
    expect(loadServerEnv({ GROQ_BASE_URL: "http://evil.example.com" }).ok).toBe(false);
    expect(loadServerEnv({ GROQ_BASE_URL: "http://127.0.0.1:4010" }).ok).toBe(true);
  });
});
