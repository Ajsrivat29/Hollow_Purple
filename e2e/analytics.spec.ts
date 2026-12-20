import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";

import type { APIRequestContext } from "@playwright/test";

import type { Dashboard, InsightsView } from "../lib/analytics/types.ts";
import { SEEDED_SITE } from "./global-setup";
import { expect, openDirectoryFor, openTab, test } from "./helpers";

/**
 * Owner Analytics against the real app: three seeded demo owners (see
 * global-setup), each of whom must only ever see their own business.
 */
const SAME_ORIGIN = { origin: "http://localhost:3100" };
const BROWSER_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";

const as = (owner: "Maria" | "Sam" | "Priya") => {
  const tokens = JSON.parse(readFileSync(path.join(process.cwd(), ".e2e-data", "analytics-sessions.json"), "utf8")) as Record<string, string>;
  return { ...SAME_ORIGIN, cookie: `el_account=${tokens[owner]}` };
};

const dashboard = async (request: APIRequestContext, owner: "Maria" | "Sam" | "Priya", query = "") => {
  const res = await request.get(`/api/analytics/dashboard${query}`, { headers: as(owner) });
  expect(res.status(), await res.text()).toBe(200);
  expect(res.headers()["cache-control"]).toBe("no-store");
  return ((await res.json()) as { dashboard: Dashboard }).dashboard;
};
const insights = async (request: APIRequestContext, owner: "Maria" | "Sam" | "Priya") => {
  const res = await request.get("/api/analytics/insights", { headers: as(owner) });
  expect(res.status(), await res.text()).toBe(200);
  return ((await res.json()) as { insights: InsightsView }).insights;
};

test("every analytics endpoint answers 401 without a session", async ({ request }) => {
  const anyone = { headers: SAME_ORIGIN };
  const forged = { headers: { ...SAME_ORIGIN, cookie: `el_account=${"a".repeat(43)}` } };
  for (const options of [anyone, forged]) {
    for (const url of ["dashboard", "dashboard?businessId=demo-liv-salon", "insights", "export?format=csv", "export?format=pdf"]) {
      expect((await request.get(`/api/analytics/${url}`, options)).status(), url).toBe(401);
    }
    for (const url of ["actions", "import", "redemptions", "business"]) {
      expect((await request.post(`/api/analytics/${url}`, { ...options, data: { businessId: "demo-liv-salon" } })).status(), url).toBe(401);
    }
    for (const url of ["actions", "import"]) expect((await request.delete(`/api/analytics/${url}`, { ...options, data: {} })).status(), url).toBe(401);
  }
});

test("one owner can't reach another's numbers by ID, query, body or export", async ({ request }) => {
  const maria = await dashboard(request, "Maria");
  const sam = await dashboard(request, "Sam");
  expect(maria.business.name).toBe("Hearth & Crumb Bakery");
  expect(sam.business.name).toBe("Willow & Shear Hair Studio");
  expect(JSON.stringify(maria)).not.toMatch(/Willow|Northfield|blow-out|demo-/);
  expect(JSON.stringify(sam)).not.toMatch(/Hearth|Juniper|Free bun|demo-/);

  const get = (url: string) => request.get(`/api/analytics/${url}`, { headers: as("Maria") });
  const post = (url: string, data: unknown) => request.post(`/api/analytics/${url}`, { headers: as("Maria"), data });

  // Naming another business is "not found"; any other unknown setting is simply refused.
  for (const [url, status] of [
    ["dashboard?businessId=demo-liv-salon", 404],
    ["dashboard?business_id=demo-liv-salon", 404],
    ["dashboard?range=7d&id=demo-liv-salon", 422],
    ["insights?businessId=demo-liv-salon", 404],
    ["export?format=csv&businessId=demo-liv-salon", 404],
  ] as const) {
    const res = await get(url);
    expect(res.status(), url).toBe(status);
    expect(await res.text()).not.toMatch(/Willow/);
  }
  // There is no route that takes a business in its path.
  for (const url of ["dashboard/demo-liv-salon", "demo-liv-salon", "export/demo-liv-salon"]) expect((await get(url)).status(), url).toBe(404);

  const samIdea = (await insights(request, "Sam")).insights[0].id;
  await insights(request, "Maria");
  expect((await post("business", { businessId: "demo-liv-salon" })).status()).toBe(404);
  expect((await post("business", { position: 7 })).status()).toBe(422);
  expect((await post("actions", { insightId: samIdea })).status()).toBe(404);
  expect((await post("actions", { insightId: samIdea, businessId: "demo-liv-salon" })).status()).toBe(404);
  expect((await post("redemptions", { promotionId: sam.promotions.rows[0].id, count: 3 })).status()).toBe(404);
  expect((await post("import", { source: "pos", csv: "date,amount\n2026-01-01,1", businessId: "demo-liv-salon" })).status()).toBe(404);

  // A page on another site can't make changes with the owner's cookie.
  const cross = await request.post("/api/analytics/business", { headers: { cookie: as("Maria").cookie, origin: "https://evil.example" }, data: { position: 1 } });
  expect(cross.status()).toBe(403);

  const csv = await get("export?format=csv&range=30d");
  expect(csv.status()).toBe(200);
  expect(csv.headers()["content-disposition"]).toMatch(/attachment; filename="essex-local-hearth-crumb-bakery-.*\.csv"/);
  const text = await csv.text();
  expect(text).toContain("Free bun with any coffee");
  expect(text).not.toMatch(/Willow|Juniper|Northfield|blow-out/);
  const pdf = await get("export?format=pdf");
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  const bytes = (await pdf.body()).toString("latin1");
  expect(bytes.startsWith("%PDF-")).toBe(true);
  expect(bytes).toContain("Hearth");
  expect(bytes).not.toMatch(/Willow|Juniper|Northfield/);
});

test("clicks and views on a claimed business are counted for its owner alone", async ({ request }) => {
  const before = { sam: await dashboard(request, "Sam", "?range=today"), priya: await dashboard(request, "Priya", "?range=today") };
  const visitor = { ...SAME_ORIGIN, "user-agent": BROWSER_UA };

  const page = await request.get(`/b/${SEEDED_SITE.slug}`, { headers: visitor });
  const html = await page.text();
  expect(html).toContain(`ping="/b/${SEEDED_SITE.slug}/hit?a=call"`);
  expect(page.headers()["content-security-policy"]).toContain("connect-src 'self'");
  expect((await request.post(`/b/${SEEDED_SITE.slug}/hit?a=call`, { headers: visitor, data: "PING" })).status()).toBe(204);
  expect((await request.post("/api/track", { headers: visitor, data: { businessId: SEEDED_SITE.businessId, action: "directions" } })).status()).toBe(204);
  // Public and write only: the same quiet answer for a business nobody holds, and no extra fields.
  expect((await request.post("/api/track", { headers: visitor, data: { businessId: "demo-liv-sushi", action: "call" } })).status()).toBe(204);
  expect((await request.post("/api/track", { headers: visitor, data: { businessId: SEEDED_SITE.businessId, action: "call", count: 500 } })).status()).toBe(422);
  // The owner's own click isn't counted.
  await request.post("/api/track", { headers: { ...as("Sam"), "user-agent": BROWSER_UA }, data: { businessId: SEEDED_SITE.businessId, action: "call" } });

  await expect.poll(async () => (await dashboard(request, "Sam", "?range=today")).web!.clicks.total - before.sam.web!.clicks.total).toBe(2);
  expect((await dashboard(request, "Priya", "?range=today")).web!.clicks.total).toBe(before.priya.web!.clicks.total);
});

test("a real browser's click on a call button reaches the owner's numbers", async ({ browser, request }) => {
  const clicks = async (owner: "Sam" | "Maria") => (await dashboard(request, owner, "?range=today")).web!.clicks;
  // A passer-by: their own browser, no cookies, and not announcing itself as a robot.
  const context = await browser.newContext({ baseURL: "http://localhost:3100", userAgent: BROWSER_UA, extraHTTPHeaders: { "x-forwarded-for": "10.200.1.2" } });
  const page = await context.newPage();

  // On a published website, with no scripts at all: the browser's own `ping`.
  const sam = await clicks("Sam");
  await page.goto(`/b/${SEEDED_SITE.slug}`);
  await page.locator('a[href^="tel:"]').first().click();
  await expect.poll(async () => (await clicks("Sam")).call - sam.call).toBe(1);

  // On a listing in the directory: the card's own link, then the one in its detail panel.
  // A fresh tab each time, because following a tel: link can leave a tab busy.
  const maria = await clicks("Maria");
  const listing = async () => {
    const tab = await context.newPage();
    return { tab, card: await openDirectoryFor(tab, "Hearth & Crumb Bakery") };
  };
  const first = await listing();
  await first.card.getByRole("link", { name: /^Call Hearth & Crumb Bakery/ }).click();
  await expect.poll(async () => (await clicks("Maria")).call - maria.call).toBe(1);
  const second = await listing();
  await second.card.getByRole("button", { name: "Hearth & Crumb Bakery", exact: true }).click();
  await second.tab.getByRole("dialog").getByRole("link", { name: "Call", exact: true }).click();
  await expect.poll(async () => (await clicks("Maria")).call - maria.call).toBe(2);
  await context.close();
});

test("Maria signs in, reads the week, acts on it, and exports it", async ({ page }) => {
  const dialogs: string[] = [];
  page.on("dialog", (d) => {
    dialogs.push(d.message());
    d.dismiss();
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  // Signed out, the page only offers to sign in. The old address leads to the Analytics tab.
  await page.goto("/account/analytics");
  await expect(page).toHaveURL(/\/dashboard\/analytics$/);
  await expect(page.getByRole("heading", { level: 1, name: "Sign in to see your numbers" })).toBeVisible();

  await page.getByRole("main").getByRole("link", { name: "Owner sign in" }).click();
  await page.getByRole("button", { name: "Use email code" }).click();
  await page.getByRole("textbox", { name: "Email", exact: true }).fill("maria.demo@example.com");
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByRole("textbox", { name: "Digit 6 of 6" })).toHaveValue(/^\d$/);
  await page.getByRole("button", { name: "Verify code" }).click();
  // Two businesses share Maria's email: pick one.
  await page.getByRole("button", { name: "Hearth & Crumb Bakery", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  // A short tour the first time only.
  const tour = page.getByRole("dialog");
  await expect(tour.getByRole("heading", { name: "Start at the top" })).toBeVisible();
  for (let i = 0; i < 3; i++) await tour.getByRole("button", { name: "Next" }).click();
  await tour.getByRole("button", { name: "Got it" }).click();
  await expect(tour).toBeHidden();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Hearth & Crumb Bakery" })).toBeVisible();
  await expect(tour).toBeHidden();
  await page.getByRole("button", { name: "Show the tour" }).click();
  await page.keyboard.press("Escape");
  await expect(tour).toBeHidden();

  const section = (name: string) => page.getByRole("region", { name, exact: true });
  await expect(section("Today at a glance")).toBeVisible();
  await expect(page.getByText("These numbers are made up", { exact: false })).toBeVisible();
  const headline = page.getByTestId("headline");
  await expect(headline.getByText("AI generated")).toBeVisible();
  await expect(headline.getByText(/day is your quiet one\./)).toBeVisible();
  await headline.getByText("The numbers behind this").click();
  await expect(headline.getByText("Slowest day")).toBeVisible();

  // Every part of the old single page, each on its tab.
  for (const [tab, names] of [
    ["Customers", ["Ratings and reviews", "Customers"]],
    ["Promotions", ["Promotion results"]],
    ["Settings", ["Your data"]],
    ["AI Tools", ["What to do this week"]],
  ] as const) {
    await openTab(page, tab);
    for (const name of names) await expect(section(name)).toBeVisible();
  }
  await expect(section("What to do this week").getByRole("article")).toHaveCount(3);
  await openTab(page, "Analytics");
  for (const name of ["This week vs last week", "When you’re busy", "Website and listing"]) await expect(section(name)).toBeVisible();
  await expect(page.getByTestId("benchmark-note")).toContainText("Anonymous");

  // The heatmap works from the keyboard.
  const grid = page.getByRole("grid", { name: /Average visits by weekday and hour/ });
  await grid.locator('[tabindex="0"]').focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await expect(grid.locator("td:focus")).toHaveAttribute("aria-label", /^Tuesday 8 AM–9 AM.*visits$/);

  // Dates. (The tour is closed, so the page is usable again.)
  await page.getByRole("button", { name: "7 days", exact: true }).click();
  await expect(page.getByText("Showing last 7 days.")).toBeVisible();
  await page.getByRole("button", { name: "Custom", exact: true }).click();
  const custom = page.getByRole("form", { name: "Custom dates" });
  const to = await custom.getByLabel("To").inputValue();
  await custom.getByLabel("From").fill(to);
  await custom.getByRole("button", { name: "Show" }).click();
  await expect(page.getByText(/^Showing [A-Z][a-z]{2} \d{1,2}\.$/)).toBeVisible();
  await page.getByRole("button", { name: "30 days", exact: true }).click();
  await expect(page.getByText("Showing last 30 days.")).toBeVisible();

  // Exports download this business's file.
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download CSV" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toContain("hearth-crumb-bakery");
  expect(await readFile(await file.path(), "utf8")).toContain("Free bun with any coffee");

  // Do it for me: a promotion appears, and can be taken back.
  const promos = section("Promotion results");
  await openTab(page, "Promotions");
  await expect(promos.getByRole("article").first()).toBeVisible();
  const count = await promos.getByRole("article").count();
  const idea = section("What to do this week").getByRole("article", { name: "Warm up your quiet time" });
  await openTab(page, "AI Tools");
  await idea.getByRole("button", { name: /^Do it for me/ }).click();
  await expect(idea.getByText(/^Done\. It’s on your listing until/)).toBeVisible();
  await openTab(page, "Promotions");
  // A long list holds the rest back until asked.
  await promos.getByRole("button", { name: /^Show more \(\d+\)/ }).click();
  await expect(promos.getByRole("article")).toHaveCount(count + 1);
  await openTab(page, "AI Tools");
  await idea.getByRole("button", { name: "Undo" }).click();
  await expect(idea.getByRole("button", { name: /^Do it for me/ })).toBeVisible();
  await openTab(page, "Promotions");
  await expect(promos.getByRole("article")).toHaveCount(count);
  await openTab(page, "AI Tools");

  const reply = section("What to do this week").getByRole("article", { name: "Reply to a recent review" });
  await reply.getByRole("button", { name: /^Do it for me/ }).click();
  await expect(reply.getByRole("textbox", { name: "Draft to copy" })).toHaveValue(/Thank you/);

  // Logging that a deal was used.
  await openTab(page, "Promotions");
  const bun = promos.getByRole("article", { name: "Free bun with any coffee" });
  const used = bun.locator("dl > div", { hasText: "Used" }).locator("dd");
  const usedBefore = Number((await used.innerText()).replace(/,/g, ""));
  await bun.getByRole("button", { name: /^Someone used this/ }).click();
  await bun.getByLabel("Times used").fill("2");
  await bun.getByRole("button", { name: "Save" }).click();
  await expect(used).toHaveText(String(usedBefore + 2));

  // An upload replaces the demo reviews; nasty text stays text.
  await openTab(page, "Settings");
  await page.getByTestId("file-reviews").setInputFiles({ name: "r.csv", mimeType: "text/csv", buffer: Buffer.from("date,rating\nnot-a-date,5") });
  await expect(section("Your data").getByRole("alert")).toContainText("Line 2");
  const today = to;
  await page.getByTestId("file-reviews").setInputFiles({ name: "r.csv", mimeType: "text/csv", buffer: Buffer.from(`date,rating,text\n${today} 00:00,2,"<img src=x onerror=alert(1)> slow line"`) });
  await expect(section("Your data").getByText("Added 1 rows.")).toBeVisible();
  const reviews = section("Ratings and reviews");
  await openTab(page, "Customers");
  await expect(reviews.getByText("<img src=x onerror=alert(1)> slow line")).toBeVisible();
  await expect(page.locator('img[src="x"]')).toHaveCount(0);
  await openTab(page, "Settings");
  await page.getByRole("button", { name: "Remove upload for Reviews" }).click();
  await page.getByRole("button", { name: "Yes, remove it" }).click();
  await openTab(page, "Customers");
  await expect(reviews.getByText("<img src=x", { exact: false })).toHaveCount(0);

  // The second business, chosen by name; the first one's numbers don't linger.
  await page.getByLabel("Business shown").selectOption({ label: "Juniper Lane Café" });
  await expect(page.getByRole("heading", { level: 1, name: "Juniper Lane Café" })).toBeVisible();
  await openTab(page, "Promotions");
  await expect(section("Promotion results").getByRole("article", { name: "Study hour refill" })).toBeVisible();
  await expect(page.getByText("Free bun with any coffee")).toHaveCount(0);

  // On a phone nothing pushes the page sideways, on any tab.
  await page.setViewportSize({ width: 360, height: 780 });
  for (const tab of ["Overview", "Analytics", "Customers", "Promotions", "AI Tools", "Website", "Settings"] as const) {
    await openTab(page, tab);
    await expect(page.getByRole("tabpanel").getByRole("status").filter({ hasText: /^Loading/ })).toHaveCount(0);
    // Charts redraw a frame after the width changes, so this waits for them to settle.
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), tab).toBeLessThanOrEqual(0);
  }
  await openTab(page, "Analytics");
  await expect(section("When you’re busy")).toBeVisible();

  expect(dialogs).toEqual([]);
  expect(errors).toEqual([]);
});

test("nothing from one owner's visit is left on screen for the next person at the same browser", async ({ page }) => {
  const sams = page.locator("header, main").getByText(/Willow & Shear|sam\.demo/);
  await page.addInitScript(() => localStorage.setItem("el.analytics.tour", "done"));
  const signIn = async (email: string) => {
    await page.getByRole("button", { name: "Use email code" }).click();
    await page.getByRole("textbox", { name: "Email", exact: true }).fill(email);
    await page.getByRole("button", { name: "Send code" }).click();
    await expect(page.getByRole("textbox", { name: "Digit 6 of 6" })).toHaveValue(/^\d$/);
    await page.getByRole("button", { name: "Verify code" }).click();
  };
  await page.goto("/account");
  await signIn("sam.demo@example.com");
  await expect(page.getByRole("heading", { level: 1, name: "Willow & Shear Hair Studio" })).toBeVisible();

  for (const tab of ["Customers", "Promotions", "Settings"] as const) await openTab(page, tab);

  // The session ends elsewhere. The next tab shows only the way to sign in: nothing of Sam's is left, even hidden.
  await page.context().clearCookies();
  await page.getByRole("tab", { name: "Promotions" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sign in to see your numbers" })).toBeVisible();
  await expect(page.getByRole("banner").getByRole("link", { name: "Sign in" })).toBeVisible();
  await expect(sams).toHaveCount(0);

  // Someone else signs in at the same browser, without a reload in between.
  // Slow answers, so anything left over from before would have time to be seen.
  await page.route("**/api/analytics/**", async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  await page.getByRole("main").getByRole("link", { name: "Owner sign in" }).click();
  await signIn("priya.demo@example.com");
  await expect(page.getByRole("heading", { level: 1, name: "Northfield Family Apothecary" })).toBeVisible();
  await expect(page.getByTestId("loading").filter({ visible: true })).toHaveCount(1);
  await expect(sams).toHaveCount(0);
});

test("when someone else signs in elsewhere, the next tab shows only their business", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("el.analytics.tour", "done"));
  const tokens = JSON.parse(readFileSync(path.join(process.cwd(), ".e2e-data", "analytics-sessions.json"), "utf8")) as Record<string, string>;
  const become = (owner: "Sam" | "Priya") => page.context().addCookies([{ name: "el_account", value: tokens[owner], url: "http://localhost:3100" }]);
  await become("Sam");
  await page.goto("/dashboard");
  for (const tab of ["Customers", "Promotions", "Website", "Settings"] as const) {
    await openTab(page, tab);
    await expect(page.getByRole("tabpanel").getByRole("status").filter({ hasText: /^Loading/ })).toHaveCount(0);
  }
  await expect(page.getByRole("heading", { level: 1, name: "Willow & Shear Hair Studio" })).toBeVisible();

  await become("Priya");
  await openTab(page, "Promotions");
  await expect(page.getByRole("heading", { level: 1, name: "Northfield Family Apothecary" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Promotion results" }).getByRole("article", { name: "Flu season bundle" })).toBeVisible();
  // Not on screen, and not tucked away in a tab kept for later either. The header has caught up too.
  await expect(page.getByRole("banner").getByRole("link", { name: /priya\.demo/ })).toBeVisible();
  await expect(page.locator("header, main").getByText(/Willow & Shear|sam\.demo|New client blow-out/)).toHaveCount(0);
});
