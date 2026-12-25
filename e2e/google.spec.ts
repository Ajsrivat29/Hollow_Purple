import type { Page } from "@playwright/test";

import { SEEDED_OTHER_MAIL, SEEDED_PAIR } from "./global-setup";
import { expect, expectBusiness, landOnDashboard, openTab, skipTour, test, verifyOverApi } from "./helpers";

/**
 * "Continue with Google", against a local stand-in for Google: a user sees no
 * dashboard, an owner lands only on their own, and no other business's address
 * or id gets them anywhere.
 */
const mine = { id: "demo-mil-chemist", name: "Millburn Corner Chemist", email: "chemist.owner@gmail.com" };
const theirs = { id: "demo-liv-cvs", email: "rival.owner@gmail.com" };
const SAME_ORIGIN = { origin: "http://localhost:3100" };

async function continueWithGoogle(page: Page, email: string, name: string, opts: { verified?: boolean; cancel?: boolean } = {}) {
  await page.goto("/account");
  await page.getByRole("link", { name: "Continue with Google" }).click();
  await expect(page.getByRole("heading", { name: "Fake Google sign-in" })).toBeVisible();
  await page.getByLabel("Google email").fill(email);
  await page.getByLabel("Name").fill(name);
  if (opts.verified === false) await page.getByLabel("Email verified").uncheck();
  await page.getByRole("button", { name: opts.cancel ? "Cancel" : "Allow" }).click();
}

const header = (page: Page) => page.getByRole("banner");
const noSideScroll = async (page: Page) =>
  expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test("a new Google account is a user: public view, a header with name and role, no dashboard", async ({ page, context }) => {
  const account = await page.goto("/account");
  expect(account?.headers()["x-frame-options"]).toBe("DENY");
  expect(account?.headers()["cross-origin-opener-policy"]).toBe("same-origin-allow-popups");
  expect(account?.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  await expect(page.getByRole("heading", { level: 1, name: "Sign in or sign up" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Use email code" })).toBeVisible();

  const callback = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/auth/google/callback");
  await continueWithGoogle(page, "just.visiting@gmail.com", "Val Visitor");
  expect((await callback).headers()["referrer-policy"]).toBe("no-referrer");
  await expect(page).toHaveURL("http://localhost:3100/account");
  await expect(header(page).getByRole("link", { name: /Val Visitor.*User/ })).toBeVisible();
  const cookie = (await context.cookies()).find((c) => c.name === "el_account");
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax", path: "/" });

  await expect(page.getByRole("heading", { level: 1, name: "Your dashboard" })).toBeVisible();
  await expect(page.getByText("Role: User")).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Business sections" })).toHaveCount(0);
  for (const path of ["/dashboard", "/account/analytics", "/dashboard/settings"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "This page isn’t available" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Business sections" })).toHaveCount(0);
  }
  expect((await page.request.get("/api/analytics/dashboard")).status()).toBe(404);

  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto("/account");
  await expect(header(page).getByRole("button", { name: "Sign out" })).toBeVisible();
  await noSideScroll(page);

  // Signing out ends the session on the server, not just in this browser.
  await header(page).getByRole("button", { name: "Sign out" }).click();
  await expect(header(page).getByRole("link", { name: "Sign in" })).toBeVisible();
  await context.addCookies([{ ...cookie!, expires: -1 }]);
  expect((await page.request.get("/api/account/session")).status()).toBe(401);
});

test("cancelled or unverified Google sign-ins are explained, and sign nobody in", async ({ page }) => {
  await continueWithGoogle(page, "someone@gmail.com", "Someone", { cancel: true });
  await expect(page.getByText("Google sign-in was cancelled.")).toBeVisible();
  await expect(page).toHaveURL(/\/account$/);

  await continueWithGoogle(page, "unverified@gmail.com", "Unverified", { verified: false });
  await expect(page.getByText("isn’t verified")).toBeVisible();
  expect((await page.request.get("/api/account/session")).status()).toBe(401);

  // An answer this browser never asked for is refused.
  await page.goto("/api/auth/google/callback?code=abc&state=forged");
  await expect(page.getByText("Google sign-in didn’t work.")).toBeVisible();
});

test("an owner lands on their own dashboard and can't see or change anyone else's", async ({ page, playwright, baseURL }) => {
  await skipTour(page);
  for (const [i, claim] of [mine, theirs].entries()) {
    const other = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": `10.202.9.${i}` } });
    await verifyOverApi(other, claim.id, claim.email);
    await other.dispose();
  }

  await continueWithGoogle(page, mine.email.toUpperCase(), "Chris Chemist");
  await landOnDashboard(page);
  await expectBusiness(page, mine.name);
  await openTab(page, "Settings");
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByRole("article", { name: mine.name })).toBeVisible();
  // The customer pages still know who this is, and lead back here.
  await page.goto("/");
  await expect(header(page).getByRole("link", { name: /Chris Chemist.*Owner/ })).toHaveAttribute("href", "/dashboard");

  await page.goto(`/build/${theirs.id}`);
  await expect(page.getByRole("heading", { level: 1, name: "That business isn’t open in your account" })).toBeVisible();

  const api = page.request;
  const id = theirs.id;
  const multipart = { businessId: id, file: { name: "a.png", mimeType: "image/png", buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]) } };
  const promotion = { businessId: id, title: "Free", description: "Today.", endsOn: new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10) };
  const facts = { businessName: "Taken over", category: "retail", phone: "973-555-0100", address: { street: "1 Main Street", town: "Millburn", state: "NJ", zip: "07041" }, services: [{ name: "Anything" }] };
  const post = (url: string, data: unknown) => api.post(url, { data, headers: SAME_ORIGIN });
  const attempts: [string, Promise<{ status(): number }>][] = [
    ["site", api.get(`/api/sites/${id}`)],
    ["generate", post("/api/sites/generate", { businessId: id, facts })],
    ["regenerate", post("/api/sites/regenerate", { businessId: id, section: "hero" })],
    ["save", api.put("/api/sites/save", { data: { businessId: id }, headers: SAME_ORIGIN })],
    ["publish", post("/api/sites/publish", { businessId: id })],
    ["takedown", post("/api/sites/takedown", { businessId: id })],
    ["upload", api.post("/api/sites/upload", { multipart, headers: SAME_ORIGIN })],
    ["choose", post("/api/account/business", { businessId: id })],
    ["promotion", post("/api/account/promotions", promotion)],
    ["remove promotion", api.delete("/api/account/promotions", { data: { businessId: id, id: "0".repeat(16) }, headers: SAME_ORIGIN })],
    ["dashboard", api.get(`/api/analytics/dashboard?businessId=${id}`)],
    ["insights", api.get(`/api/analytics/insights?businessId=${id}`)],
    ["export", api.get(`/api/analytics/export?format=csv&businessId=${id}`)],
    ["agent job", post("/api/analytics/actions", { insightId: "x", businessId: id })],
    ["agent undo", api.delete("/api/analytics/actions", { data: { insightId: "x", businessId: id }, headers: SAME_ORIGIN })],
    ["import", post("/api/analytics/import", { source: "foot_traffic", csv: "date\n2026-12-01", businessId: id })],
    ["remove import", api.delete("/api/analytics/import", { data: { source: "foot_traffic", businessId: id }, headers: SAME_ORIGIN })],
    ["redemption", post("/api/analytics/redemptions", { promotionId: "x", count: 1, businessId: id })],
    ["switch", post("/api/analytics/business", { position: 0, businessId: id })],
  ];
  for (const [name, attempt] of attempts) expect((await attempt).status(), name).toBe(404);

  // Another site's page can't sign this browser out or change anything.
  expect((await api.post("/api/account/logout", { headers: { origin: "https://evil.example" } })).status()).toBe(403);
  expect((await api.get("/api/analytics/dashboard")).status()).toBe(200);
});

test("two businesses on one email go to a chooser of only those", async ({ page }) => {
  await skipTour(page);
  await continueWithGoogle(page, SEEDED_PAIR.email, "Terry Twoshops");
  await expect(page.getByRole("heading", { level: 1, name: "Choose a business" })).toBeVisible();
  const choices = page.getByRole("list", { name: "Your businesses" }).getByRole("button");
  await expect(choices).toHaveCount(2);
  await expect(page.getByRole("article")).toHaveCount(0);
  expect((await page.request.get("/api/analytics/dashboard")).status()).toBe(409);

  await page.getByRole("button", { name: "Copper Kettle Bistro" }).click();
  await landOnDashboard(page);
  await openTab(page, "Settings");
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByRole("article", { name: "Copper Kettle Bistro" })).toBeVisible();
  // Even their own other business is closed until they switch to it.
  expect((await page.request.get(`/api/sites/${SEEDED_PAIR.businesses[0]}`)).status()).toBe(404);
  // The switcher lists their two and nobody else's; switching opens the other and closes this one.
  const switcher = page.getByLabel("Business shown");
  await expect(switcher.locator("option")).toHaveCount(2);
  await switcher.selectOption(SEEDED_PAIR.businesses[0]);
  await expect(page.getByRole("article", { name: "Copper Kettle Bistro" })).toHaveCount(0);
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect.poll(async () => (await page.request.get(`/api/sites/${SEEDED_PAIR.businesses[0]}`)).status()).toBe(200);
  expect((await page.request.get(`/api/sites/${SEEDED_PAIR.businesses[1]}`)).status()).toBe(404);
});

test("a mailbox Google doesn't run opens its business only after one email code", async ({ page }) => {
  await skipTour(page);
  await continueWithGoogle(page, SEEDED_OTHER_MAIL.email, "Olive Oven");
  await expect(page.getByText("confirm it once with a code")).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(0);
  expect((await page.request.get(`/api/sites/${SEEDED_OTHER_MAIL.businesses[0]}`)).status()).toBe(404);

  await page.getByRole("button", { name: "Use email code" }).click();
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByRole("textbox", { name: "Digit 6 of 6" })).toHaveValue(/^\d$/);
  await page.getByRole("button", { name: "Verify code" }).click();
  await landOnDashboard(page);
  await openTab(page, "Settings");
  await expect(page.getByRole("article", { name: "Sal & Rosa's Brick Oven" })).toBeVisible();
  await page.goto("/");
  await expect(header(page).getByRole("link", { name: /Olive Oven.*Owner|Owner/ })).toBeVisible();
});

/* ── One Tap: the card in the corner ── */

async function withGoogleCard(page: Page, email: string, name: string) {
  await page.addInitScript((who) => localStorage.setItem("fake-one-tap", JSON.stringify(who)), { email, name });
}

const card = (page: Page) => page.getByRole("button", { name: /^Continue as / });

test("the corner card signs a visitor up in one click, onto a dashboard of every website", async ({ page }) => {
  await withGoogleCard(page, "tap.visitor@gmail.com", "Tessa Tap");
  await page.goto("/");
  await card(page).click();

  await expect(page).toHaveURL("http://localhost:3100/account");
  await expect(page.getByRole("heading", { level: 1, name: "Your dashboard" })).toBeVisible();
  await expect(page.getByText("Role: User")).toBeVisible();
  await expect(header(page).getByRole("link", { name: /Tessa Tap.*User/ })).toBeVisible();
  const websites = page.getByRole("list", { name: "Websites" });
  await expect(websites.getByRole("listitem").first()).toBeVisible();
  await expect(card(page)).toHaveCount(0);

  await page.getByRole("searchbox", { name: "Search websites" }).fill("hearth");
  await expect(websites.getByRole("listitem")).toHaveCount(1);
  await expect(websites.getByRole("link", { name: "Visit the Hearth & Crumb Bakery website" })).toBeVisible();
  await page.getByRole("combobox", { name: "Town" }).selectOption("millburn");
  await expect(page.getByText("No websites match.")).toBeVisible();

  await page.setViewportSize({ width: 320, height: 700 });
  await page.getByRole("searchbox", { name: "Search websites" }).fill("");
  await expect(websites.getByRole("listitem").first()).toBeVisible();
  await noSideScroll(page);

  // Signed out again, the card is offered again.
  await header(page).getByRole("button", { name: "Sign out" }).click();
  await expect(card(page)).toBeVisible();
});

test("the corner card takes an owner straight to their own shop's dashboard", async ({ page, playwright, baseURL }) => {
  const shop = { id: "demo-map-bakehouse", name: "Maple & Rye Bakehouse", email: "tap.baker@gmail.com" };
  const owner = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": "10.203.1.1" } });
  await verifyOverApi(owner, shop.id, shop.email);
  await owner.dispose();

  await withGoogleCard(page, shop.email, "Bea Baker");
  await page.goto("/");
  await card(page).click();
  await landOnDashboard(page);
  await expectBusiness(page, shop.name);
  await expect(card(page)).toHaveCount(0);
});

test("a card's token works only from this site, in the browser that was offered it", async ({ request, playwright, baseURL }) => {
  const offer = (await (await request.get("/api/auth/google/onetap")).json()) as { enabled: boolean; clientId: string; nonce: string };
  expect(offer.enabled).toBe(true);
  const tokenFor = async (nonce: string) => {
    const query = new URLSearchParams({ client_id: offer.clientId, nonce, email: "tap.check@gmail.com", name: "Check" });
    return ((await (await request.get(`http://127.0.0.1:4011/gsi/credential?${query}`)).json()) as { credential: string }).credential;
  };
  const url = "/api/auth/google/onetap";
  const credential = await tokenFor(offer.nonce);

  expect((await request.post(url, { data: { credential } })).status()).toBe(403); // no Origin
  expect((await request.post(url, { data: { credential }, headers: { origin: "https://evil.example" } })).status()).toBe(403);
  const stranger = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": "10.203.1.2" } });
  expect((await stranger.post(url, { data: { credential }, headers: SAME_ORIGIN })).status()).toBe(401); // never offered
  await stranger.dispose();
  expect((await request.post(url, { data: { credential: await tokenFor("someone-elses") }, headers: SAME_ORIGIN })).status()).toBe(401);
  expect((await request.post(url, { data: { credential: "not.a.real-token-at-all-xx" }, headers: SAME_ORIGIN })).status()).toBe(401);
  expect((await request.get("/api/account/session")).status()).toBe(401);

  const ok = await request.post(url, { data: { credential }, headers: SAME_ORIGIN });
  expect(await ok.json()).toEqual({ next: "/account" });
  expect((await request.get("/api/account/session")).status()).toBe(200);
});
