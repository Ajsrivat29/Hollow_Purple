import { readFileSync } from "node:fs";
import path from "node:path";

import type { Locator, Page } from "@playwright/test";

import { DEMO_OWNERS } from "../lib/server/analytics/seed.ts";
import { expect, expectBusiness, openTab, panel, sectionLink, test, type SectionName } from "./helpers";

/**
 * The owner dashboard's sections against the real app: routing, the keyboard, old
 * addresses, where each feature lives, how it fits a screen, and that one owner
 * can't open another's business by address or API.
 */
const SAME_ORIGIN = { origin: "http://localhost:3100" };
const [MARIA, SAM] = DEMO_OWNERS;

/** What a salon sees in its menu. Kitchen and Menu are for restaurants. */
const SECTIONS: [SectionName, string][] = [
  ["Overview", "/dashboard"],
  ["Amicable", "/dashboard/assistant"],
  ["AI Tools", "/dashboard/ai-tools"],
  ["Inbox", "/dashboard/inbox"],
  ["Customers", "/dashboard/customers"],
  ["Appointments", "/dashboard/appointments"],
  ["Promotions", "/dashboard/promotions"],
  ["Website", "/dashboard/website"],
  ["Analytics", "/dashboard/analytics"],
  ["Tasks & Reminders", "/dashboard/tasks"],
  ["Documents", "/dashboard/documents"],
  ["Finance", "/dashboard/finance"],
  ["Settings", "/dashboard/settings"],
];

async function signIn(page: Page, owner: "Maria" | "Sam" | "Priya") {
  const tokens = JSON.parse(readFileSync(path.join(process.cwd(), ".e2e-data", "analytics-sessions.json"), "utf8")) as Record<string, string>;
  await page.context().addCookies([{ name: "el_account", value: tokens[owner], url: "http://localhost:3100" }]);
  // The first-visit tour has its own test.
  await page.addInitScript(() => localStorage.setItem("el.analytics.tour", "done"));
}

const loaded = (page: Page) => expect(panel(page).getByRole("status").filter({ hasText: /^Loading/ })).toHaveCount(0);
const path_ = (page: Page) => new URL(page.url()).pathname;

async function onSection(page: Page, name: SectionName) {
  await expect.poll(() => path_(page)).toBe(SECTIONS.find(([label]) => label === name)![1]);
  await expect(sectionLink(page, name)).toHaveAttribute("aria-current", "page");
  await expect(page.locator('.sidebar nav a[aria-current="page"]')).toHaveCount(1);
}

test("every section opens at its own address, and a reload and the back button keep it", async ({ page }) => {
  await signIn(page, "Sam");
  await page.goto("/dashboard");

  for (const [name] of SECTIONS) {
    await openTab(page, name);
    await onSection(page, name);
    await loaded(page);
    await page.reload();
    await onSection(page, name);
    await loaded(page);
  }

  await openTab(page, "Overview");
  await openTab(page, "Analytics");
  await openTab(page, "Customers");
  await page.goBack();
  await onSection(page, "Analytics");
  await page.goBack();
  await onSection(page, "Overview");
  await page.goForward();
  await onSection(page, "Analytics");
});

test("the menu works from the keyboard, with a visible focus ring", async ({ page }) => {
  await signIn(page, "Sam");
  await page.goto("/dashboard");
  await sectionLink(page, "Overview").focus();
  await page.keyboard.press("Tab");
  await expect(sectionLink(page, "Amicable")).toBeFocused();
  expect(await sectionLink(page, "Amicable").evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
  await page.keyboard.press("Enter");
  await onSection(page, "Amicable");
});

test("the old addresses lead to the new places", async ({ page }) => {
  await signIn(page, "Sam");
  for (const [from, name] of [
    ["/account/analytics", "Analytics"],
    ["/account/radar", "Inbox"],
    ["/account/radar?gmail=cancelled", "Settings"],
    ["/account/voice", "AI Tools"],
    ["/app/tools", "AI Tools"],
    ["/app/insights", "Analytics"],
    ["/account", "Overview"],
  ] as const) {
    await page.goto(from);
    await expect(sectionLink(page, name), from).toBeVisible();
    if (from.includes("gmail")) {
      await expect(page.getByText("Gmail wasn’t connected. Nothing changed.")).toBeVisible();
      // Said once, then gone from the address.
      await expect(page).toHaveURL(/\/dashboard\/settings$/);
    }
  }
  await page.goto("/account/voice");
  await expect(page).toHaveURL(/\/dashboard\/ai-tools\/voice$/);
  // A page that doesn't exist opens the first one.
  await page.goto("/dashboard/no-such-page");
  await onSection(page, "Overview");
});

test("links that point into a page arrive at the right place", async ({ page }) => {
  await signIn(page, "Sam");
  await page.goto("/dashboard/inbox");
  await page.getByRole("link", { name: "Where messages come from" }).click();
  await onSection(page, "Settings");
  await expect(page.locator("#message-sources")).toBeFocused();
  await page.goBack();
  await onSection(page, "Inbox");
});

test("each of the features that were here before is on exactly one page", async ({ page }) => {
  await signIn(page, "Sam");
  await page.goto("/dashboard");

  const region = (name: string) => (p: Locator) => p.getByRole("region", { name, exact: true });
  const button = (name: string | RegExp) => (p: Locator) => p.getByRole("button", { name });
  const link = (name: string | RegExp) => (p: Locator) => p.getByRole("link", { name });
  const heading = (name: string) => (p: Locator) => p.getByRole("heading", { name, exact: true });
  const features: [string, SectionName, (p: Locator) => Locator][] = [
    ["Today at a glance", "Overview", region("Today at a glance")],
    ["Key numbers", "Overview", (p) => p.getByRole("list", { name: "Key numbers" })],
    ["The tour", "Overview", button("Show the tour")],
    ["This week vs last week", "Analytics", region("This week vs last week")],
    ["Busy hours", "Analytics", region("When you’re busy")],
    ["Website numbers", "Analytics", region("Website and listing")],
    ["CSV export", "Analytics", link("Download CSV")],
    ["PDF export", "Analytics", link("Download PDF")],
    ["Message checking", "Inbox", button(/^Check now/)],
    ["Pasting a message", "Inbox", button("Paste a message")],
    ["Reply voice", "Inbox", (p) => p.locator("summary", { hasText: "Your reply voice" })],
    ["Ratings and reviews", "Customers", region("Ratings and reviews")],
    ["Customer counts", "Customers", region("Customers")],
    ["Adding a promotion", "Promotions", button("Add a promotion")],
    ["Promotion results", "Promotions", region("Promotion results")],
    ["Weekly ideas", "AI Tools", region("What to do this week")],
    ["Voice Inbox", "AI Tools", link(/^Voice Inbox/)],
    ["Website Studio", "Website", link(/^(Edit website|Improve your listing)$/)],
    ["Directory listing", "Website", link("Find it in the directory")],
    ["Visitor insights", "Website", heading("Visitor insights")],
    ["Website preview", "Website", region("Preview")],
    ["Account", "Settings", heading("Account")],
    ["Data uploads", "Settings", region("Your data")],
    ["Website message form", "Settings", button(/^Turn the form o/)],
    ["Gmail connection", "Settings", button(/^(Connect Gmail|Disconnect)/)],
    ["Deleting message data", "Settings", button("Delete all Reply Radar data")],
    ["Changing the owner email", "Settings", button("Change owner email")],
    ["Signing out", "Settings", button("Sign out")],
  ];

  const found = new Map<string, SectionName[]>(features.map(([name]) => [name, []]));
  for (const [label] of SECTIONS) {
    await openTab(page, label);
    await loaded(page);
    // What each page is expected to hold arrives after it opens.
    if (label === "AI Tools") await expect(panel(page).getByRole("region", { name: "What to do this week" }).getByRole("article").first()).toBeVisible();
    for (const [, home, locate] of features) if (home === label) await expect(locate(panel(page)).filter({ visible: true }).first()).toBeVisible();
    for (const [name, , locate] of features) {
      const count = await locate(panel(page)).filter({ visible: true }).count();
      expect(count, `${name} on ${label}`).toBeLessThanOrEqual(1);
      if (count) found.get(name)!.push(label);
    }
  }
  expect(Object.fromEntries(found)).toEqual(Object.fromEntries(features.map(([name, home]) => [name, [home]])));
});

test("no page scrolls sideways, from a small phone to a wide screen", async ({ page }) => {
  await signIn(page, "Sam");
  for (const [width, height] of [
    [320, 700],
    [390, 844],
    [820, 1180],
    [1366, 768],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto("/dashboard");
    for (const [name] of SECTIONS) {
      await openTab(page, name);
      await loaded(page);
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name} at ${width}`)
        .toBeLessThanOrEqual(0);
    }
  }
  // On a laptop the key numbers are there without scrolling.
  await page.goto("/dashboard");
  await expect(page.getByRole("list", { name: "Key numbers" }).getByRole("listitem")).toHaveCount(6);
  await expect(page.getByRole("list", { name: "Key numbers" })).toBeInViewport({ ratio: 1 });
});

test("an owner can't open another business by its address or through any API", async ({ page }) => {
  const theirs = MARIA.businesses[0];
  await signIn(page, "Sam");
  const mine = "Willow & Shear Hair Studio";
  for (const url of [`/dashboard?businessId=${theirs}`, `/dashboard/customers?business=${theirs}`, `/dashboard/settings?businessId=${theirs}`]) {
    await page.goto(url);
    await expectBusiness(page, mine);
    await loaded(page);
    await expect(page.getByText(/Hearth & Crumb|maria\.demo/)).toHaveCount(0);
  }
  // Their business in the address is just a page that doesn't exist.
  await page.goto(`/dashboard/${theirs}`);
  await expectBusiness(page, mine);
  await expect(page.getByText(/Hearth & Crumb|maria\.demo/)).toHaveCount(0);
  await page.goto(`/build/${theirs}`);
  await expect(page.getByRole("heading", { level: 1, name: "That business isn’t open in your account" })).toBeVisible();

  const get = (url: string) => page.request.get(url);
  const send = (url: string, data: unknown) => page.request.post(url, { data, headers: SAME_ORIGIN });
  const attempts: [string, Promise<{ status(): number; text(): Promise<string> }>][] = [
    ["numbers", get(`/api/analytics/dashboard?businessId=${theirs}`)],
    ["ideas", get(`/api/analytics/insights?businessId=${theirs}`)],
    ["export", get(`/api/analytics/export?format=csv&businessId=${theirs}`)],
    ["website", get(`/api/sites/${theirs}`)],
    ["messages", get(`/api/radar?businessId=${theirs}`)],
    ["voice notes", get(`/api/voice?businessId=${theirs}`)],
    ["switch", send("/api/account/business", { businessId: theirs })],
    ["promotion", send("/api/account/promotions", { businessId: theirs, title: "Free", description: "Today.", endsOn: new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10) })],
    ["upload", send("/api/analytics/import", { source: "foot_traffic", csv: "date\n2026-12-01", businessId: theirs })],
    ["publish", send("/api/sites/publish", { businessId: theirs })],
  ];
  for (const [name, attempt] of attempts) {
    const res = await attempt;
    expect(res.status(), name).toBe(404);
    expect(await res.text(), name).not.toMatch(/Hearth|maria\.demo/);
  }

  // An owner of two is offered those two and nothing else.
  await page.context().clearCookies();
  await signIn(page, "Maria");
  await page.goto("/dashboard");
  await expect(page.getByLabel("Business shown").locator("option")).toHaveText(["Hearth & Crumb Bakery", "Juniper Lane Café"]);
  await expect(page.getByText(mine)).toHaveCount(0);
  expect(SAM.businesses).not.toContain(await page.getByLabel("Business shown").inputValue());
});
