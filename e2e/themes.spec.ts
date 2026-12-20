import { readFileSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";

import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";

import { expect, test } from "./helpers";

/**
 * "What customers keep saying" in the real app, against the fake AI server: the
 * card on the Overview and the full view under Customers, at a laptop and a 390px
 * phone width, run with the keyboard and checked with axe, with its loading,
 * empty, error and retry states.
 */
const SIZES = [
  { name: "laptop", width: 1366, height: 768 },
  { name: "phone", width: 390, height: 844 },
] as const;

const DATA = path.join(process.cwd(), ".e2e-data", "sites");
const BAKERY = "demo-liv-bakery";
const SALON = "demo-liv-salon";
const THEMES_URL = "/dashboard/customers/themes";

type Owner = "Maria" | "Sam" | "Oven";

async function signIn(page: Page, owner: Owner) {
  const tokens = JSON.parse(readFileSync(path.join(process.cwd(), ".e2e-data", "analytics-sessions.json"), "utf8")) as Record<string, string>;
  await page.context().addCookies([{ name: "el_account", value: tokens[owner], url: "http://localhost:3100" }]);
  await page.addInitScript(() => localStorage.setItem("el.analytics.tour", "done"));
}

const card = (page: Page) => page.getByRole("region", { name: "What customers keep saying" });
/** The tags as saved on the server: what the numbers on screen must agree with. */
const saved = (businessId: string) =>
  JSON.parse(readFileSync(path.join(DATA, "analytics", businessId, "themes.json"), "utf8")) as { tags: Record<string, { theme: string; sentiment: string }[]> };
const countOf = (businessId: string, theme: string, sentiment: string) => Object.values(saved(businessId).tags).filter((tags) => tags.some((t) => t.theme === theme && t.sentiment === sentiment)).length;

async function noAxeViolations(page: Page, selector: string) {
  const { violations } = await new AxeBuilder({ page }).include(selector).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

const overflow = (page: Page) => page.evaluate(() => ({ x: document.documentElement.scrollWidth - window.innerWidth, y: document.documentElement.scrollHeight - window.innerHeight }));

for (const size of SIZES) {
  test.describe(`at ${size.name} width`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test("the Overview shows praise, a complaint and one fix by itself, and every theme opens to real reviews", async ({ page }) => {
      await signIn(page, "Maria");
      await page.goto("/dashboard");
      const box = card(page);
      await expect(box).toContainText(/Top praise/, { timeout: 90_000 });
      await expect(box).toContainText("Top complaint");
      await expect(box).toContainText("Try an order-ahead option", { timeout: 90_000 });
      await expect(box).toContainText(/Based on \d+ reviews, last updated /);
      await expect(box).toContainText("AI tagged");
      expect((await overflow(page)).x).toBeLessThanOrEqual(0);
      // On a laptop the whole Overview, card included, still shows without scrolling.
      if (size.name === "laptop") {
        await expect.poll(async () => (await overflow(page)).y).toBeLessThanOrEqual(0);
        await expect(box).toBeInViewport({ ratio: 1 });
      }
      await noAxeViolations(page, '[data-testid="themes-card"]');
      await page.screenshot({ path: `test-results/themes-overview-${size.name}.png` });
      await box.screenshot({ path: `test-results/themes-card-${size.name}.png` });

      const see = box.getByRole("link", { name: /^See the reviews/ });
      await see.focus();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(new RegExp(`${THEMES_URL}$`));
      const screen = page.getByTestId("themes-screen");
      await expect(screen.getByTestId("theme-fix")).toContainText("Try an order-ahead option");
      await expect(screen.getByRole("heading", { name: "Top praise" })).toBeVisible();
      await expect(screen.getByRole("heading", { name: "Top complaints" })).toBeVisible();

      await page.screenshot({ path: `test-results/themes-closed-${size.name}.png` });
      // As it first opens, the whole view shows on a laptop without scrolling.
      if (size.name === "laptop") expect((await overflow(page)).y).toBeLessThanOrEqual(0);

      // Every theme: its count matches the saved tags, and opening it shows that many reviews.
      const basis = Object.keys(saved(BAKERY).tags).length;
      await expect(screen.getByTestId("themes-basis")).toContainText(`Based on ${basis} reviews`);
      const items = screen.getByTestId("theme");
      const total = await items.count();
      expect(total).toBeGreaterThanOrEqual(2);
      for (let i = 0; i < total; i++) {
        const item = items.nth(i);
        const [kind, theme] = (await item.getAttribute("id"))!.split("-");
        const count = countOf(BAKERY, theme, kind);
        expect(count).toBeGreaterThanOrEqual(3);
        await expect(item.getByTestId("theme-statement")).toContainText(new RegExp(`^${count} of ${basis} reviews mention `));
        await item.locator("summary").focus();
        await page.keyboard.press("Enter");
        const reviews = item.getByTestId("theme-review");
        await expect(reviews.first()).toBeVisible();
        if (count > 5) {
          await item.getByRole("button", { name: `Show more (${count - 5})` }).focus();
          await page.keyboard.press("Enter");
        }
        await expect(reviews).toHaveCount(count);
        const first = reviews.first();
        await expect(first).toContainText(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}, \d{4}/);
        await expect(first).toContainText(/[1-5] of 5 stars/);
        await expect(first).toContainText("Demo data");
        await expect(first.locator("mark")).toBeVisible();
      }
      await noAxeViolations(page, '[data-testid="themes-screen"]');
      expect((await overflow(page)).x).toBeLessThanOrEqual(0);
      await page.screenshot({ path: `test-results/themes-full-${size.name}.png`, fullPage: true });
    });

    test("with no reviews, explains how reviews get in", async ({ page }) => {
      await signIn(page, "Oven");
      await page.goto("/dashboard");
      await expect(card(page).getByTestId("themes-empty")).toContainText("Upload a CSV of your reviews");
      await page.goto(THEMES_URL);
      const empty = page.getByTestId("themes-empty");
      await expect(empty).toContainText("No reviews yet");
      await expect(empty.getByRole("link", { name: "Upload your reviews" })).toBeVisible();
      await noAxeViolations(page, '[data-testid="themes-screen"]');
      expect((await overflow(page)).x).toBeLessThanOrEqual(0);
    });
  });
}

test("shows loading, then an honest error with Try again that works", async ({ page }) => {
  rmSync(path.join(DATA, "analytics", SALON, "themes.json"), { force: true });
  await signIn(page, "Sam");
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  let failed = false;
  await page.route("**/api/themes", async (route) => {
    if (route.request().method() === "GET") {
      await held;
      return route.continue();
    }
    if (failed) return route.continue();
    failed = true;
    return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "AI_UNAVAILABLE", message: "Every AI writer stopped responding. Please try again in a minute." } }) });
  });
  await page.goto(THEMES_URL);
  await expect(page.getByRole("status").filter({ hasText: "Loading what customers keep saying…" })).toBeAttached();
  release();
  const error = page.getByTestId("themes-error");
  await expect(error).toContainText("try again", { ignoreCase: true });
  await expect(page.getByTestId("theme")).toHaveCount(0);
  await error.getByRole("button", { name: "Try again" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("themes-basis")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId("themes-error")).toHaveCount(0);
});

test("one owner can't see another's reviews by screen, address or API", async ({ page }) => {
  await signIn(page, "Sam");
  await page.goto(`${THEMES_URL}?businessId=${BAKERY}`);
  await expect(page.getByTestId("themes-screen")).toContainText("Willow & Shear Hair Studio");
  await expect(page.getByText(/Hearth & Crumb|barely moved|line for a coffee/)).toHaveCount(0);

  const read = await page.request.get(`/api/themes?businessId=${BAKERY}`);
  expect(read.status()).toBe(404);
  expect(await read.text()).not.toContain("wait");
  const run = await page.request.post("/api/themes", { headers: { origin: "http://localhost:3100" }, data: { action: "refresh", businessId: BAKERY } });
  expect(run.status()).toBe(404);
  const mine = (await (await page.request.get("/api/themes")).json()) as { state: { business: string } };
  expect(mine.state.business).toContain("Willow");
  const crossSite = await page.request.post("/api/themes", { headers: { origin: "https://evil.example" }, data: { action: "refresh" } });
  expect(crossSite.status()).toBe(403);

  await page.context().clearCookies();
  expect((await page.request.get("/api/themes")).status()).toBe(401);
});

test("the audit log shows model calls for tagging and for the suggestion", async ({ page }) => {
  await signIn(page, "Maria");
  await page.goto("/dashboard");
  await expect(card(page)).toContainText("Try an order-ahead option", { timeout: 90_000 });
  const dir = path.join(DATA, "state", "ai-audit");
  const runs = readdirSync(dir)
    .flatMap((f) => readFileSync(path.join(dir, f), "utf8").split("\n").filter(Boolean))
    .map((line) => JSON.parse(line) as { feature: string; businessId: string; outcome: string; calls: { stage: string; ok: boolean }[] })
    .filter((r) => r.businessId === BAKERY && r.outcome === "ai");
  for (const feature of ["themes-tags", "themes-fix"]) {
    const found = runs.find((r) => r.feature === feature)!;
    expect(found, feature).toBeTruthy();
    for (const stage of ["plan", "work", "review"]) expect(found.calls.some((c) => c.stage === stage && c.ok), `${feature} ${stage}`).toBe(true);
  }
});
