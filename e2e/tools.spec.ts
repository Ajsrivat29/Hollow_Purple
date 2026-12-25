/**
 * The shopper tools (Compare with AI, Ask before you go) and the Business tools
 * page, in the real app against the fake AI server.
 */
import path from "node:path";

import type { Page } from "@playwright/test";

import { createAccountSessions } from "../lib/server/account/session.ts";
import { createOtpService, normalizeContact } from "../lib/server/sites/otp.ts";
import { DEMO_OWNERS } from "../lib/server/analytics/seed.ts";
import { expect, openTab, skipTour, test, verifyOverApi } from "./helpers";

const SECRET = "e2e-session-secret-0123456789abcdef0123456789";
const SAME_ORIGIN = { origin: "http://localhost:3100" };
const SHOP = "local-the-able-baker-south-orange";
const PARTNER = { tool: "partner", goal: "weekday" } as const;

/** A sign-in of the test's own: an owner of `active`, or (owner: false) a user who owns nothing. */
async function signIn(page: Page, email: string, options: { active?: string; owner?: boolean } = {}) {
  const sessions = createAccountSessions({ dir: path.join(process.cwd(), ".e2e-data", "sites", "account-sessions"), secret: SECRET });
  const contactHash = createOtpService({ secret: SECRET, sender: null }).contactHash(normalizeContact(email));
  const token = await sessions.create({ contactHash, email, active: options.active, owner: options.owner });
  await page.context().addCookies([{ name: "el_account", value: token, url: "http://localhost:3100" }]);
}



/** The test server lists demo places, which carry no tools. Make one result a free-directory listing, as on the real site. */
async function withFreeListing(page: Page) {
  await page.route("**/api/search*", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.places[0] = { ...body.places[0], id: "local-sweet-kneads-livingston", isChain: false };
    await route.fulfill({ response, json: body });
  });
}

test("compares the listed results and cites their facts", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Compare with AI" }).click();
  const dialog = page.getByRole("dialog", { name: "Compare these listings" });
  await dialog.getByLabel("What matters for your visit?").fill("Which of these can I visit today?");
  await dialog.getByRole("button", { name: "Compare listings" }).click();
  await expect(dialog.getByText("lists an address you can visit.", { exact: false })).toBeVisible();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
});

test("answers a question about one listing before a visit", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("article").first().getByRole("button").first().click();
  const sheet = page.getByRole("dialog");
  await sheet.getByText("Ask before you go").click();
  await sheet.getByLabel("Ask about hours, contact or offer terms").fill("What are the opening hours?");
  await sheet.getByRole("button", { name: "Check the listing" }).click();
  await expect(sheet.getByText("Supported by the listing")).toBeVisible();
});

test.describe("business tools belong to the signed-in owner of that business", () => {
  test("a visitor who is not signed in gets no tools, on the page or the API", async ({ page, request }) => {
    await page.goto(`/business-tools/${SHOP}`);
    await expect(page.getByRole("heading", { name: "Business tools are for business owners" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Find a partner" })).toHaveCount(0);
    await expect(page.getByLabel("When it runs")).toHaveCount(0);
    const res = await request.post("/api/business-tools", { headers: SAME_ORIGIN, data: { ...PARTNER, businessId: SHOP } });
    expect(res.status()).toBe(401);
  });

  test("a shopper with an account, who owns no business, gets no tools either", async ({ page }) => {
    await signIn(page, "shopper-tools@example.com", { owner: false });
    await page.goto(`/business-tools/${SHOP}`);
    await expect(page.getByRole("heading", { name: "Business tools are for business owners" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Find a partner" })).toHaveCount(0);
    const res = await page.request.post("/api/business-tools", { headers: SAME_ORIGIN, data: { ...PARTNER, businessId: SHOP } });
    expect(res.status()).toBe(404);
  });

  test("the directory shows no Business tools to a visitor or a shopper account", async ({ page }) => {
    for (const shopper of [false, true]) {
      if (shopper) await signIn(page, "shopper-cards@example.com", { owner: false });
      await withFreeListing(page);
      const known = page.waitForResponse((r) => r.url().includes("/api/auth/me"));
      await page.goto("/");
      await expect(page.getByRole("article").first()).toBeVisible();
      // Wait until the page has learned who is signed in; the link must still not appear.
      await known;
      await page.waitForTimeout(1500);
      await expect(page.getByRole("link", { name: /Business tools/ })).toHaveCount(0);
      await page.getByRole("article").first().getByRole("button").first().click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await expect(page.getByRole("link", { name: /Business tools/ })).toHaveCount(0);
    }
  });

  test("a signed-in owner sees Business tools on the listings, opening their own business's tools", async ({ page, request }) => {
    const email = "owner-cards@example.com";
    await verifyOverApi(request, "local-montclair-juicerie", email);
    await signIn(page, email, { active: "local-montclair-juicerie" });
    await withFreeListing(page);
    await page.goto("/");
    // The page re-sorts what it was given, so look at every card for the one we changed.
    const link = page.getByRole("article").getByRole("link", { name: /Business tools/ });
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute("href", "/business-tools/local-montclair-juicerie");
    await link.locator("xpath=ancestor::article").getByRole("button").first().click();
    await expect(page.getByRole("dialog").getByRole("link", { name: /Business tools/ })).toHaveAttribute("href", "/business-tools/local-montclair-juicerie");
  });

  test("an owner suggests a nearby partner and keeps their promotion terms word for word", async ({ page, request }) => {
    const email = "owner-tools@example.com";
    await verifyOverApi(request, SHOP, email);
    await signIn(page, email, { active: SHOP });
    await page.goto(`/business-tools/${SHOP}`);
    await page.getByRole("button", { name: "Find a partner" }).click();
    await expect(page.getByText("Try a shared weekday afternoon", { exact: false })).toBeVisible();
    await page.getByLabel("Offer", { exact: false }).first().fill("$2 off any latte");
    await page.getByLabel("When it runs").fill("Tuesdays, 2–4 pm");
    await page.getByRole("button", { name: "Draft promotion" }).click();
    await expect(page.getByText("Offer: $2 off any latte", { exact: false })).toBeVisible();
  });

  test("an owner can't use the tools for someone else's business", async ({ page, request }) => {
    // Signed in as a shop's owner, but the shop asked about is not theirs.
    const email = "owner-other-tools@example.com";
    await verifyOverApi(request, "local-sweet-kneads-livingston", email);
    await signIn(page, email, { active: "local-sweet-kneads-livingston" });
    await page.goto(`/business-tools/${SHOP}`);
    await expect(page.getByRole("heading", { name: "Business tools are for business owners" })).toBeVisible();
    const res = await page.request.post("/api/business-tools", { headers: SAME_ORIGIN, data: { ...PARTNER, businessId: SHOP } });
    expect(res.status()).toBe(404);
  });

  test("the owner finds them on the AI Tools tab, for their own business", async ({ page }) => {
    const [maria] = DEMO_OWNERS;
    await skipTour(page);
    await signIn(page, maria.email, { active: maria.businesses[0] });
    await page.goto("/dashboard");
    await openTab(page, "AI Tools");
    await page.getByRole("link", { name: /Business tools/ }).click();
    await expect(page).toHaveURL(/\/dashboard\/ai-tools\/business-tools$/);
    await expect(page.getByRole("heading", { level: 1, name: /Business tools for.*Hearth & Crumb Bakery/ })).toBeVisible();
  });
});
