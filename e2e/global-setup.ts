import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { createAccountSessions } from "../lib/server/account/session.ts";
import { DEMO_OWNERS, seedDemo } from "../lib/server/analytics/seed.ts";
import { createAnalyticsStore } from "../lib/server/analytics/store.ts";
import { buildPage } from "../lib/server/sites/build.ts";
import { createOtpService, normalizeContact } from "../lib/server/sites/otp.ts";
import { createSiteStore } from "../lib/server/sites/store.ts";
import { intakeFactsSchema, siteCopySchema } from "../lib/sites/schemas.ts";

/** The same value playwright.config.ts gives the server. */
const SECRET = "e2e-session-secret-0123456789abcdef0123456789";

/** A published website for one demo analytics owner, so its click counting can be tried. */
export const SEEDED_SITE = { businessId: "demo-liv-salon", slug: "willow-and-shear-hair-studio-e2e2", phone: "973-555-0105" };

export const SEEDED_DRAFT = {
  businessId: "demo-wo-cleaners",
  name: "Pleasant Valley Cleaners",
  slug: "pleasant-valley-cleaners-e2e1",
};

/** Start every run from an empty site store, with one unclaimed draft already in it. */
export default async function globalSetup() {
  const dir = path.join(process.cwd(), ".e2e-data", "sites");
  await rm(path.join(process.cwd(), ".e2e-data"), { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const store = createSiteStore(dir);

  const facts = intakeFactsSchema.parse({
    businessName: SEEDED_DRAFT.name,
    category: "repair",
    phone: "973-555-0124",
    address: { street: "212 Pleasant Valley Way", town: "West Orange", state: "NJ", zip: "07052" },
    services: [{ name: "Dry cleaning" }],
  });
  const copy = siteCopySchema.parse({
    heroHeadline: `${SEEDED_DRAFT.name} in West Orange`,
    heroSubheadline: "See what we offer and how to reach us.",
    metaDescription: `${SEEDED_DRAFT.name} in West Orange, NJ. Services and contact details.`,
  });
  const page = buildPage({ businessId: SEEDED_DRAFT.businessId, facts, copy, indexable: false });
  if (page.issues.some((i) => i.severity === "error")) throw new Error("seed draft failed its own checks");

  await store.putHtml(SEEDED_DRAFT.slug, page.html);
  await store.update(SEEDED_DRAFT.businessId, (r) => ({
    ...r,
    siteStatus: "draft",
    siteSlug: SEEDED_DRAFT.slug,
    siteHtmlPath: `html/${SEEDED_DRAFT.slug}.html`,
  }));

  await seedAnalytics(dir, store);
  await seedOwner(store, SEEDED_PAIR);
  await seedOwner(store, SEEDED_OTHER_MAIL);
  await signedIn(dir, "Oven", SEEDED_OTHER_MAIL);
}

/** Two businesses registered to one email, so the chooser can be tried without waiting between codes. */
export const SEEDED_PAIR = { email: "two.shops@gmail.com", businesses: ["demo-mil-starbucks", "demo-mil-bistro"] };
/** One registered to an address Google doesn't run, for the one-code confirmation. */
export const SEEDED_OTHER_MAIL = { email: "oven-owner@example.com", businesses: ["demo-liv-pizza"] };

/** Three demo owners for the analytics tests, each already signed in once. */
async function seedAnalytics(dir: string, store: ReturnType<typeof createSiteStore>) {
  await seedDemo({ store, analytics: createAnalyticsStore(path.join(dir, "analytics")), secret: SECRET });

  const facts = intakeFactsSchema.parse({
    businessName: "Willow & Shear Hair Studio",
    category: "salon",
    phone: SEEDED_SITE.phone,
    address: { street: "19 Hillside Ave", town: "Livingston", state: "NJ", zip: "07039" },
    services: [{ name: "Haircut" }],
  });
  const copy = siteCopySchema.parse({
    heroHeadline: "Willow & Shear Hair Studio in Livingston",
    heroSubheadline: "See what we offer and how to reach us.",
    metaDescription: "Willow & Shear Hair Studio in Livingston, NJ. Services and contact details.",
  });
  const page = buildPage({ businessId: SEEDED_SITE.businessId, facts, copy, indexable: false });
  await store.putHtml(SEEDED_SITE.slug, page.html);
  await store.update(SEEDED_SITE.businessId, (r) => ({
    ...r,
    siteStatus: "published",
    siteSlug: SEEDED_SITE.slug,
    siteHtmlPath: `html/${SEEDED_SITE.slug}.html`,
    publishedAt: new Date().toISOString(),
  }));

  const sessions = createAccountSessions({ dir: path.join(dir, "account-sessions"), secret: SECRET });
  const otp = createOtpService({ secret: SECRET, sender: null });
  const tokens: Record<string, string> = {};
  for (const owner of DEMO_OWNERS) {
    tokens[owner.name] = await sessions.create({ contactHash: otp.contactHash(normalizeContact(owner.email)), email: owner.email, active: owner.businesses[0] });
  }
  await writeFile(path.join(dir, "..", "analytics-sessions.json"), JSON.stringify(tokens));
}

/** Adds a ready-made session for an owner to the tokens the specs read. */
async function signedIn(dir: string, name: string, owner: { email: string; businesses: string[] }) {
  const file = path.join(dir, "..", "analytics-sessions.json");
  const tokens = JSON.parse(await readFile(file, "utf8")) as Record<string, string>;
  const sessions = createAccountSessions({ dir: path.join(dir, "account-sessions"), secret: SECRET });
  const contactHash = createOtpService({ secret: SECRET, sender: null }).contactHash(normalizeContact(owner.email));
  tokens[name] = await sessions.create({ contactHash, email: owner.email, active: owner.businesses[0] });
  await writeFile(file, JSON.stringify(tokens));
}

/** Registers the business(es) to an email, as if their owner had claimed them earlier. */
async function seedOwner(store: ReturnType<typeof createSiteStore>, owner: { email: string; businesses: string[] }) {
  const contact = normalizeContact(owner.email);
  const contactHash = createOtpService({ secret: SECRET, sender: null }).contactHash(contact);
  const stamp = new Date().toISOString();
  for (const businessId of owner.businesses) {
    await store.update(businessId, (r) => ({
      ...r,
      siteStatus: "claimed",
      claimedBy: { channel: "email", masked: contact.masked, contactHash, matchesRecord: false },
      claimVerifiedAt: stamp,
      approvedAt: stamp,
    }));
  }
}
