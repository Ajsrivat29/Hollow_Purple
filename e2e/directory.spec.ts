import { expect, test } from "./helpers";
import type { SearchResponse } from "../lib/types";

test("a temporary pagination error leaves the first page visible and allows a retry", async ({ page }) => {
  let moreRequests = 0;
  let nextPage: SearchResponse["places"] = [];

  await page.route("**/api/search?*", async (route) => {
    const { searchParams } = new URL(route.request().url());
    if (searchParams.has("cursor")) {
      moreRequests += 1;
      if (moreRequests === 1) {
        await route.fulfill({ status: 503, json: { error: { code: "UPSTREAM_ERROR", message: "Temporary outage" } } });
        return;
      }
      await route.fulfill({
        json: { places: nextPage, source: "demo", nextCursor: null, total: 2, hiddenChains: 0, hiddenNoOffer: 0, partial: false, fallback: null } satisfies SearchResponse,
      });
      return;
    }

    const response = await route.fetch();
    const result = await response.json() as SearchResponse;
    nextPage = result.places.slice(1, 2);
    await route.fulfill({ response, json: { ...result, places: result.places.slice(0, 1), nextCursor: "test-cursor", total: 2 } });
  });

  await page.goto("/");
  const results = page.locator("#results");
  await expect(page.getByRole("article")).toHaveCount(1);
  await page.getByRole("button", { name: "Show more results" }).click();
  await expect(results.getByRole("alert")).toContainText("More results couldn’t load");
  await expect(page.getByRole("article")).toHaveCount(1);
  await page.getByRole("button", { name: "Try loading more again" }).click();
  await expect(page.getByRole("article")).toHaveCount(2);
  await expect(results.getByRole("alert")).toHaveCount(0);
});

test("visit time and open-now search stay in sync and Escape returns focus", async ({ page }) => {
  await page.goto("/");
  const plan = page.getByRole("button", { name: "Plan a visit" });
  await plan.click();
  const dialog = page.getByRole("dialog", { name: "When are you going?" });
  await expect(dialog.getByLabel("Day")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(plan).toBeFocused();

  await plan.click();
  await dialog.getByRole("button", { name: "Show open businesses" }).click();
  await expect(page).toHaveURL(/visit=/);
  // The picker is a modal dialog: the page behind it takes no typing until it has closed.
  await expect(dialog).toBeHidden();

  await page.getByRole("main").getByRole("searchbox").fill("sushi open now");
  await expect(page.getByRole("button", { name: "Open now", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page).not.toHaveURL(/visit=/);
});

test("closing the mobile map returns to the same part of the list", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const card = page.locator("#results article").nth(6);
  await card.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
  const scrollTop = await page.evaluate(() => window.scrollY);
  expect(scrollTop).toBeGreaterThan(1000);

  const map = page.getByRole("region", { name: "Map of results" });
  await page.getByRole("button", { name: "Show map" }).click();
  await expect(map).toBeVisible();
  await page.getByRole("button", { name: "Show list" }).click();
  await expect(map).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeCloseTo(scrollTop, 0);
  await expect(card).toBeInViewport();
});
