import { readFileSync } from "node:fs";
import path from "node:path";

import type { Locator, Page } from "@playwright/test";

import { DEMO_OWNERS } from "../lib/server/analytics/seed.ts";
import { TABS } from "../lib/dashboard/tabs.ts";
import { expect, openTab, test } from "./helpers";

/**
 * The owner dashboard's tabs against the real app: routing, the keyboard, old
 * addresses, where each feature lives, how much fits on a screen, and that one
 * owner can't open another's business by address or API.
 */
const SAME_ORIGIN = { origin: "http://localhost:3100" };
const [MARIA, SAM] = DEMO_OWNERS;

type Name = (typeof TABS)[number]["label"];

async function signIn(page: Page, owner: "Maria" | "Sam" | "Priya") {
  const tokens = JSON.parse(readFileSync(path.join(process.cwd(), ".e2e-data", "analytics-sessions.json"), "utf8")) as Record<string, string>;
  await page.context().addCookies([{ name: "el_account", value: tokens[owner], url: "http://localhost:3100" }]);
  // The first-visit tour has its own test.
  await page.addInitScript(() => localStorage.setItem("el.analytics.tour", "done"));
}

const tab = (page: Page, name: Name) => page.getByRole("tab", { name, exact: true });
const panel = (page: Page) => page.getByRole("tabpanel");
const loaded = (page: Page) => expect(panel(page).getByRole("status").filter({ hasText: /^Loading/ })).toHaveCount(0);
const path_ = (page: Page) => new URL(page.url()).pathname;

async function onTab(page: Page, name: Name) {
  const { href, id } = TABS.find((t) => t.label === name)!;
  await expect.poll(() => path_(page)).toBe(href);
  await expect(tab(page, name)).toHaveAttribute("aria-selected", "true");
  await expect(page.locator('[role="tab"][aria-selected="true"]')).toHaveCount(1);
  await expect(panel(page)).toHaveAttribute("aria-labelledby", `dashboard-tab-${id}`);
}

test("every tab opens at its own address, and a reload and the back button keep it", async ({ page }) => {
  await signIn(page, "Sam");
  await page.goto("/dashboard");
  await expect(page.getByRole("tablist", { name: "Dashboard sections" }).getByRole("tab")).toHaveText(TABS.map((t) => t.label));

  for (const { label } of TABS) {
    await openTab(page, label);
    await onTab(page, label);
    await loaded(page);
    await page.reload();
    await onTab(page, label);
    await loaded(page);
  }

  await openTab(page, "Overview");
  await openTab(page, "Analytics");
  await openTab(page, "Customers");
  await page.goBack();
  await onTab(page, "Analytics");
  await page.goBack();
  await onTab(page, "Overview");
  await page.goForward();
  await onTab(page, "Analytics");
});

test("the keyboard moves along the tabs, with one tab stop and a visible focus ring", async ({ page }) => {
  await signIn(page, "Sam");
  await page.goto("/dashboard");
  await loaded(page);
  await tab(page, "Overview").focus();

  for (const [key, name] of [
    ["ArrowRight", "Analytics"],
    ["ArrowRight", "Customers"],
    ["ArrowLeft", "Analytics"],
    ["Home", "Overview"],
    ["ArrowLeft", "Settings"],
    ["ArrowRight", "Overview"],
    ["End", "Settings"],
  ] as const) {
    await page.keyboard.press(key);
    await onTab(page, name);
    await expect(tab(page, name)).toBeFocused();
    await expect(page.locator('[role="tab"][tabindex="0"]')).toHaveText(name);
  }
  expect(await tab(page, "Settings").evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");

  // Tab leaves the row rather than stepping through every tab.
  await page.keyboard.press("Tab");
  await expect(page.getByRole("navigation", { name: "Site" }).getByRole("link", { name: "Directory" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(tab(page, "Settings")).toBeFocused();

  // Space opens a focused tab too.
  await tab(page, "Website").focus();
  await page.keyboard.press(" ");
  await onTab(page, "Website");
});

test("the old addresses lead to the new tabs", async ({ page }) => {
  await signIn(page, "Sam");
  for (const [from, name] of [
    ["/account/analytics", "Analytics"],
    ["/account/radar", "Customers"],
    ["/account/radar?gmail=cancelled", "Settings"],
    ["/account/voice", "AI Tools"],
    ["/account", "Overview"],
  ] as const) {
    await page.goto(from);
    await expect(tab(page, name), from).toHaveAttribute("aria-selected", "true");
    if (from.includes("gmail")) {
      await expect(page.getByText("Gmail wasn’t connected. Nothing changed.")).toBeVisible();
      // Said once, then gone from the address.
      await expect(page).toHaveURL(/\/dashboard\/settings$/);
    }
  }
  await page.goto("/account/voice");
  await expect(page).toHaveURL(/\/dashboard\/ai-tools\/voice$/);
});

test("links that point into a tab arrive at the right place", async ({ page }) => {
  await signIn(page, "Sam");
  await page.goto("/dashboard/customers");
  await page.getByRole("link", { name: "Where messages come from" }).click();
  await onTab(page, "Settings");
  await expect(page.locator("#message-sources")).toBeFocused();
  await page.goBack();
  await onTab(page, "Customers");
});

test("each feature is on exactly one tab", async ({ page }) => {
  await signIn(page, "Sam");
  await page.goto("/dashboard");

  const region = (name: string) => (p: Locator) => p.getByRole("region", { name, exact: true });
  const button = (name: string | RegExp) => (p: Locator) => p.getByRole("button", { name });
  const link = (name: string | RegExp) => (p: Locator) => p.getByRole("link", { name });
  const heading = (name: string) => (p: Locator) => p.getByRole("heading", { name, exact: true });
  const features: [string, Name, (p: Locator) => Locator][] = [
    ["Today at a glance", "Overview", region("Today at a glance")],
    ["Key numbers", "Overview", (p) => p.getByRole("list", { name: "Key numbers" })],
    ["The tour", "Overview", button("Show the tour")],
    ["This week vs last week", "Analytics", region("This week vs last week")],
    ["Busy hours", "Analytics", region("When you’re busy")],
    ["Website numbers", "Analytics", region("Website and listing")],
    ["CSV export", "Analytics", link("Download CSV")],
    ["PDF export", "Analytics", link("Download PDF")],
    ["Message checking", "Customers", button(/^Check now/)],
    ["Pasting a message", "Customers", button("Paste a message")],
    ["Reply voice", "Customers", (p) => p.locator("summary", { hasText: "Your reply voice" })],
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
    ["Profile", "Settings", heading("Profile")],
    ["Hours, photos and contact", "Settings", region("Hours, photos and contact")],
    ["Data uploads", "Settings", region("Your data")],
    ["Website message form", "Settings", button(/^Turn the form o/)],
    ["Gmail connection", "Settings", button(/^(Connect Gmail|Disconnect)/)],
    ["Deleting message data", "Settings", button("Delete all Reply Radar data")],
    ["Changing the owner email", "Settings", button("Change owner email")],
    ["Signing out", "Settings", button("Sign out")],
  ];

  const found = new Map<string, Name[]>(features.map(([name]) => [name, []]));
  for (const { label } of TABS) {
    await openTab(page, label);
    await loaded(page);
    // The ideas arrive after the numbers.
    if (label === "AI Tools") await expect(panel(page).getByRole("region", { name: "What to do this week" }).getByRole("article").first()).toBeVisible();
    for (const [name, , locate] of features) {
      const count = await locate(panel(page)).filter({ visible: true }).count();
      expect(count, `${name} on ${label}`).toBeLessThanOrEqual(1);
      if (count) found.get(name)!.push(label);
    }
  }
  expect(Object.fromEntries(found)).toEqual(Object.fromEntries(features.map(([name, home]) => [name, [home]])));
});

test("the tabs stay on one row, bigger than the site links, and the Overview fits a laptop", async ({ page }) => {
  await signIn(page, "Sam");
  for (const [width, height] of [
    [320, 700],
    [390, 844],
    [820, 1180],
    [1366, 768],
    [1920, 1080],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto("/dashboard/settings");
    await loaded(page);
    const row = await page.locator('[role="tab"]').evaluateAll((tabs) => tabs.map((t) => Math.round(t.getBoundingClientRect().top)));
    expect(new Set(row).size, `one row at ${width}`).toBe(1);
    const size = (el: Element) => ({ text: parseFloat(getComputedStyle(el).fontSize), tall: el.getBoundingClientRect().height, pad: parseFloat(getComputedStyle(el).paddingLeft) });
    const selected = await tab(page, "Settings").evaluate(size);
    const about = await page.getByRole("navigation", { name: "Site" }).getByRole("link", { name: "About" }).evaluate(size);
    expect(selected.text).toBeGreaterThan(about.text);
    expect(selected.pad).toBeGreaterThan(about.pad);
    // The open tab is in view, even where the row has to scroll, and the page itself never scrolls sideways.
    await expect(tab(page, "Settings")).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    // The row stays put while the page scrolls.
    await page.mouse.wheel(0, 600);
    await expect(tab(page, "Settings")).toBeInViewport({ ratio: 1 });
  }

  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/dashboard");
  await loaded(page);
  await expect(page.getByRole("list", { name: "Key numbers" }).getByRole("listitem")).toHaveCount(6);
  await expect(panel(page).getByRole("link", { name: "More in Analytics" })).toBeInViewport({ ratio: 1 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(0);
});

test("an owner can't open another business by its address or through any API", async ({ page }) => {
  const theirs = MARIA.businesses[0];
  await signIn(page, "Sam");
  const mine = "Willow & Shear Hair Studio";
  for (const url of [`/dashboard?businessId=${theirs}`, `/dashboard/customers?business=${theirs}`, `/dashboard/settings?businessId=${theirs}`]) {
    await page.goto(url);
    await expect(page.getByRole("heading", { level: 1, name: mine })).toBeVisible();
    await loaded(page);
    await expect(page.getByText(/Hearth & Crumb|maria\.demo/)).toHaveCount(0);
  }
  expect((await page.goto(`/dashboard/${theirs}`))!.status()).toBe(404);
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
