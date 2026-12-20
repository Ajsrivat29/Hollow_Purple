import type { Page } from "@playwright/test";

import { ABOUT, cardFor, expect, openDirectoryFor, openTab, skipTour, test, verifyOnPage } from "./helpers";

/**
 * "Owner activated": after an owner signs up, the public site never invites
 * anyone to set that business up again, whoever looks and wherever from.
 */
const shop = { id: "demo-liv-coffee", name: "Second Shift Coffee", email: "second-shift-owner@example.com" };
const other = { id: "demo-map-laundromat", name: "Fresh Fold Laundromat" };
const BASE = "http://localhost:3100";

const invitation = (page: Page, name: string) => cardFor(page, name).getByRole("link", { name: `Get a free website for ${name}` });

/** Everywhere a logged-out visitor could be invited: the card, the detail panel and the setup address. */
async function expectNoInvitation(page: Page) {
  const card = await openDirectoryFor(page, shop.name);
  await expect(invitation(page, shop.name)).toHaveCount(0);
  await card.getByRole("button", { name: shop.name, exact: true }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("link", { name: "Call", exact: true })).toBeVisible();
  await expect(sheet.getByRole("link", { name: "Start here" })).toHaveCount(0);
  await expect(sheet.getByText(/free one-page website/i)).toHaveCount(0);

  await page.goto(`/build/${shop.id}`);
  await expect(page.getByRole("heading", { level: 1, name: `Sign in to manage ${shop.name}` })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send my code" })).toHaveCount(0);
  await expect(page.getByRole("main").getByText(/free website|claim|sign up|create/i)).toHaveCount(0);
}

test("activating a business removes every public invitation, for good", async ({ page, browser }) => {
  await skipTour(page);
  test.setTimeout(180_000);
  const headers = (n: number) => ({ baseURL: BASE, extraHTTPHeaders: { "x-forwarded-for": `10.201.7.${n}` } });

  // Someone who had the listing open before the owner signed up.
  const earlyContext = await browser.newContext(headers(1));
  const early = await earlyContext.newPage();
  await openDirectoryFor(early, shop.name);
  await expect(invitation(early, shop.name)).toBeVisible();

  // The owner signs up from the card.
  await openDirectoryFor(page, shop.name);
  await invitation(page, shop.name).click();
  await verifyOnPage(page, shop.email);
  await expect(page.getByRole("heading", { level: 1, name: `Tell us about ${shop.name}` })).toBeVisible();

  // Back to the directory page the browser kept: the invitation has gone with it.
  await page.goBack();
  await expect(cardFor(page, shop.name)).toBeVisible();
  await expect(invitation(page, shop.name)).toHaveCount(0);

  // The tab that was already open asks again as soon as it is looked at.
  await early.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(invitation(early, shop.name)).toHaveCount(0);
  await expect(cardFor(early, shop.name)).toBeVisible();
  await earlyContext.close();

  // A private window that has never signed in to anything.
  const privateContext = await browser.newContext(headers(2));
  const visitor = await privateContext.newPage();
  await expectNoInvitation(visitor);

  // Another business is unaffected.
  await openDirectoryFor(visitor, other.name);
  await expect(invitation(visitor, other.name)).toBeVisible();

  // The public API says one thing about it: no.
  const search = await privateContext.request.get(`/api/search?keyword=${encodeURIComponent(shop.name)}`);
  const place = await privateContext.request.get(`/api/place/${shop.id}`);
  const state = await privateContext.request.get(`/api/sites/${shop.id}`);
  const found = ((await search.json()) as { places: Record<string, unknown>[] }).places.find((p) => p.id === shop.id)!;
  expect(found.canOfferSiteCreation).toBe(false);
  expect(((await place.json()) as { place: Record<string, unknown> }).place.canOfferSiteCreation).toBe(false);
  expect(state.status()).toBe(401);
  for (const body of [await search.text(), await place.text(), await state.text()]) {
    expect(body).not.toMatch(/second-shift-owner|example\.com|contactHash|claimedBy|claimVerified|ownerActivated|websiteStatus|siteStatus|approvedAt|"site"/);
  }

  // Claiming signed the owner in. No tab of their dashboard offers to create or claim anything.
  await page.goto("/dashboard");
  for (const tab of ["Overview", "Analytics", "Customers", "Promotions", "AI Tools", "Website", "Settings"] as const) {
    await openTab(page, tab);
    await expect(page.getByRole("tabpanel").getByRole("status").filter({ hasText: /^Loading/ })).toHaveCount(0);
    await expect(page.getByRole("tabpanel").getByRole("link", { name: /free website|create|claim|sign up/i })).toHaveCount(0);
    await expect(page.getByRole("tabpanel").getByRole("button", { name: /free website|create|claim|sign up/i })).toHaveCount(0);
  }
  // Their dashboard has Website Studio, with nothing called "create".
  await openTab(page, "Website");
  const business = page.getByRole("article", { name: shop.name });
  await expect(business.getByRole("heading", { name: "Website Studio" })).toBeVisible();
  await expect(business.getByRole("link", { name: /create|build|claim|sign up/i })).toHaveCount(0);
  await business.getByRole("link", { name: "Improve your listing" }).click();

  // Publish a website, then delete it.
  await page.getByLabel("Tell customers about your business").fill(ABOUT);
  await page.getByRole("button", { name: "Add an item" }).click();
  await page.getByLabel("Item 1 name").fill("Drip coffee");
  await page.getByRole("button", { name: "Build my website" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Review your website" })).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Publish my website" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Your website is live" })).toBeVisible();
  const url = (await page.getByRole("link", { name: "Visit your website" }).getAttribute("href"))!;
  await openDirectoryFor(visitor, shop.name);
  await expect(cardFor(visitor, shop.name).getByRole("link", { name: `${shop.name} website (opens in a new tab)` })).toHaveAttribute("href", url);

  await page.goto(`/build/${shop.id}`);
  await page.getByRole("button", { name: "Take it down" }).click();
  await page.getByRole("button", { name: "Yes, take it down" }).click();
  await expect(page.getByText("Your page is offline")).toBeVisible();
  await expect.poll(async () => (await privateContext.request.get(url)).status()).toBe(410);

  // Deleting it brings no invitation back.
  await expectNoInvitation(visitor);

  // The owner brings it back from the dashboard.
  await page.goto("/dashboard/website");
  await page.getByRole("article", { name: shop.name }).getByRole("link", { name: "Edit website" }).click();
  await page.getByRole("button", { name: "Publish my website" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Your website is live" })).toBeVisible();
  expect((await privateContext.request.get(url)).status()).toBe(200);

  // Signed out, in the owner's own browser: the same as for anyone, with nothing of the draft left behind.
  await page.goto("/dashboard/settings");
  await page.getByRole("main").getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sign in or sign up" })).toBeVisible();
  await page.goto(`/build/${shop.id}`);
  await expect(page.getByRole("heading", { level: 1, name: `Sign in to manage ${shop.name}` })).toBeVisible();
  await expect(page.locator('iframe[title="Preview of your website"]')).toHaveCount(0);
  await privateContext.close();
});
