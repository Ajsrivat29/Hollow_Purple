import { readFileSync } from "node:fs";
import path from "node:path";

import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";

import { expect, test } from "./helpers";

/**
 * The owner assistants in the real app, against the fake AI server: Monday Brief,
 * Quiet-Hour Fill, Neighbor Swap and the Proof-it-worked report, at a laptop and
 * a 390px phone width. Each is run with the keyboard, checked with axe, and has
 * its loading, empty, error and retry states tried.
 */
const SIZES = [
  { name: "laptop", width: 1366, height: 900 },
  { name: "phone", width: 390, height: 844 },
] as const;

type Owner = "Maria" | "Sam" | "Priya";

async function signIn(page: Page, owner: Owner) {
  const tokens = JSON.parse(readFileSync(path.join(process.cwd(), ".e2e-data", "analytics-sessions.json"), "utf8")) as Record<string, string>;
  await page.context().addCookies([{ name: "el_account", value: tokens[owner], url: "http://localhost:3100" }]);
  await page.addInitScript(() => localStorage.setItem("el.analytics.tour", "done"));
}

const panelOf = (page: Page, title: string) => page.getByRole("article", { name: new RegExp(`^${title} for `) });

/** Runs an assistant from the keyboard: focus the button, press Enter, and focus lands on what it wrote. */
async function runWithKeyboard(page: Page, title: string, button: RegExp) {
  const panel = panelOf(page, title);
  // The first run's label, or the label once something is saved (the other width may have run it already).
  const run = panel.getByRole("button", { name: button });
  await run.focus();
  await page.keyboard.press("Enter");
  const result = panel.getByTestId("assist-result");
  await expect(result).toBeVisible({ timeout: 60_000 });
  await expect(result).toBeFocused();
  return { panel, result };
}

async function noAxeViolations(page: Page, title: string) {
  const { violations } = await new AxeBuilder({ page })
    .include(`article[aria-label^="${title} for "]`)
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

async function fitsTheScreen(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

for (const size of SIZES) {
  test.describe(`at ${size.name} width`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test("Monday Brief: written by the AI from the owner's numbers, with where each came from", async ({ page }) => {
      await signIn(page, "Sam");
      await page.goto("/dashboard/ai-tools");
      await expect(panelOf(page, "Monday Brief")).toBeVisible();
      const { result } = await runWithKeyboard(page, "Monday Brief", /^(Write my Monday Brief|Write it again)$/);
      await expect(result).toContainText("AI generated · planned by Gemini");
      await expect(result).toContainText(/checked by Gemini/);
      await expect(result).toContainText(/audit run /);
      // Every number opens to show which stored figure it is.
      await result.getByText("Where these numbers come from").first().click();
      await expect(result.locator("dl").first()).toBeVisible();
      await noAxeViolations(page, "Monday Brief");
      await fitsTheScreen(page);
    });

    test("Quiet-Hour Fill: finds the slow hours, and nothing reaches the listing until approved; undo takes it off", async ({ page, request }) => {
      await signIn(page, "Maria");
      await page.goto("/dashboard/promotions");
      const before = await promotionCount(page, request);
      const { panel, result } = await runWithKeyboard(page, "Quiet-Hour Fill", /^(Draft an offer for my quiet hours|Draft another offer)$/);
      await expect(result).toContainText(/Your quietest time: .+ visits on average/);
      await expect(result).toContainText(/From (demo data|your )/);
      await expect(result).toContainText("AI generated");
      expect(await promotionCount(page, request)).toBe(before);

      await panel.getByLabel("Offer title").fill(`Quiet treat ${size.name}`);
      await panel.getByRole("button", { name: "Approve and add to my listing" }).click();
      await expect(panel.getByRole("button", { name: "Undo: take it off my listing" })).toBeVisible();
      expect(await promotionCount(page, request)).toBe(before + 1);
      await panel.getByRole("button", { name: "Undo: take it off my listing" }).click();
      await expect(panel.getByRole("button", { name: "Approve and add to my listing" })).toBeVisible();
      expect(await promotionCount(page, request)).toBe(before);
      await noAxeViolations(page, "Quiet-Hour Fill");
      await fitsTheScreen(page);
    });

    test("Proof it worked: figures with the records they were counted from", async ({ page }) => {
      await signIn(page, "Maria");
      await page.goto("/dashboard/promotions");
      const { result } = await runWithKeyboard(page, "Proof it worked", /^(Check if it worked|Check again)$/);
      await result.getByText("Every figure and the records it was counted from").click();
      const table = result.getByRole("table");
      await expect(table.getByRole("columnheader", { name: "Counted from" })).toBeVisible();
      await expect(table.getByRole("row").nth(1)).toContainText(/rows/);
      await noAxeViolations(page, "Proof it worked");
      await fitsTheScreen(page);
    });

    test("Neighbor Swap: Essex County neighbors with a note to copy, and nothing sent", async ({ page }) => {
      await signIn(page, "Sam");
      await page.goto("/dashboard/ai-tools");
      const { result } = await runWithKeyboard(page, "Neighbor Swap", /^(Find neighbors to team up with|Find others)$/);
      await expect(result.getByRole("button", { name: /^Copy the note to / }).first()).toBeVisible();
      await expect(result).toContainText(/NJ|Essex|Livingston|West Orange|Millburn|Maplewood|Montclair/);
      await noAxeViolations(page, "Neighbor Swap");
      await fitsTheScreen(page);
    });
  });
}

test("shows a loading state, then an honest error with Try again that works", async ({ page }) => {
  await signIn(page, "Priya");
  // Hold the first state request so the loading state can be seen.
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/api/assist/brief", async (route) => {
    if (route.request().method() === "GET") await held;
    await route.continue();
  });
  await page.goto("/dashboard/ai-tools");
  await expect(page.getByRole("status").filter({ hasText: "Loading Monday Brief…" })).toBeAttached();
  release();
  const panel = panelOf(page, "Monday Brief");
  await expect(panel).toBeVisible();

  // The fake reviewer refuses everything asked with MOCK_REFUSE: after the retries the owner sees an error, never fixed text.
  const ask = panel.getByLabel("Anything to focus on this week? (optional)");
  await ask.fill("MOCK_REFUSE please");
  await panel.getByRole("button", { name: "Write my Monday Brief" }).focus();
  await page.keyboard.press("Enter");
  await expect(panel.getByRole("button", { name: "Working… up to a minute" })).toBeVisible();
  const error = panel.getByTestId("assist-error");
  await expect(error).toBeVisible({ timeout: 60_000 });
  await expect(error).toContainText(/try again/i);
  await expect(panel.getByTestId("assist-result")).toHaveCount(0);

  await ask.fill("");
  await error.getByRole("button", { name: "Try again" }).focus();
  await page.keyboard.press("Enter");
  await expect(panel.getByTestId("assist-result")).toBeVisible({ timeout: 60_000 });
  await expect(panel.getByTestId("assist-error")).toHaveCount(0);
});

test("shows what is missing, rather than writing anything, for a promotion with nothing recorded", async ({ page, request }) => {
  await signIn(page, "Sam");
  await page.goto("/dashboard");
  // A brand-new promotion: nobody has seen or used it yet.
  const endsOn = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
  const made = await request.post("/api/account/promotions", {
    headers: { cookie: await cookieHeader(page), origin: "http://localhost:3100" },
    data: { businessId: "demo-liv-salon", title: "Brand new blow-dry deal", description: "A free deep conditioner with any blow-dry.", endsOn },
  });
  expect(made.ok()).toBe(true);
  await page.goto("/dashboard/promotions");
  const panel = panelOf(page, "Proof it worked");
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("button", { name: /^(Check if it worked|Check again)$/ }).or(panel.getByTestId("assist-empty"))).toBeVisible();
  const pick = panel.getByLabel("Promotion");
  await pick.selectOption({ label: "Brand new blow-dry deal (nothing recorded yet)" });
  await expect(panel.getByTestId("assist-empty")).toBeVisible();
  await expect(panel.getByRole("button", { name: /^(Check if it worked|Check again)$/ })).toHaveCount(0);
});

test("one owner can't read or run another's assistants by address or API, and no key reaches the browser", async ({ page, request }) => {
  await signIn(page, "Sam");
  await page.goto("/dashboard");
  const cookie = await cookieHeader(page);
  for (const feature of ["brief", "quiet", "swap", "proof"]) {
    const read = await request.get(`/api/assist/${feature}?businessId=demo-liv-bakery`, { headers: { cookie } });
    expect(read.status()).toBe(404);
    const run = await request.post(`/api/assist/${feature}`, { headers: { cookie, origin: "http://localhost:3100" }, data: { action: "run", businessId: "demo-liv-bakery" } });
    expect(run.status()).toBe(404);
  }
  const anonymous = await request.get("/api/assist/brief");
  expect(anonymous.status()).toBe(401);

  // Every script the dashboard loaded, and the page itself: no provider key anywhere.
  const sources = await page.evaluate(() => performance.getEntriesByType("resource").map((e) => e.name).filter((n) => n.endsWith(".js") || n.includes(".js?")));
  const texts = [await page.content(), ...(await Promise.all(sources.map(async (src) => (await request.get(src)).text())))];
  for (const text of texts) expect(text).not.toMatch(/e2e-(gemini|groq|openrouter|nvidia)-key/);
});

/** How many promotions the active business has, from the owner's own account API. */
async function promotionCount(page: Page, request: import("@playwright/test").APIRequestContext) {
  const res = await request.get("/api/account/session", { headers: { cookie: await cookieHeader(page) } });
  const body = (await res.json()) as { account: { businesses: { promotions: unknown[] }[] } };
  return body.account.businesses.reduce((n, b) => n + b.promotions.length, 0);
}

async function cookieHeader(page: Page) {
  return (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
}
