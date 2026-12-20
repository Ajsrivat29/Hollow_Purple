import { test as base, expect, type APIRequestContext, type Page } from "@playwright/test";

/**
 * Every test gets its own client address, so the per-IP rate limits (which are
 * real and stay on) don't count one test's requests against another's.
 */
export const test = base.extend({
  extraHTTPHeaders: async ({}, use, testInfo) => {
    let hash = 7;
    for (const ch of testInfo.title) hash = (hash * 31 + ch.charCodeAt(0)) % 65000;
    await use({ "x-forwarded-for": `10.${Math.floor(hash / 250) % 250}.${hash % 250}.${testInfo.retry + 1}` });
  },
});
export { expect };

/** One business per template, all from the app's demo data and none with a website of its own. */
export const BUSINESSES = [
  { category: "restaurant", id: "demo-liv-sushi", name: "Koi Pond Sushi Bar", item: "Spicy tuna roll", price: "$12" },
  { category: "salon", id: "demo-wo-barber", name: "Gold Pole Barbers", item: "Haircut", price: "$30" },
  { category: "repair", id: "demo-liv-tailor", name: "Stitch Theory Tailoring", item: "Hemming", price: "from $15" },
  { category: "medical", id: "demo-liv-pediatrics", name: "Maple Grove Pediatric Partners", item: "Check-ups", price: "" },
  { category: "retail", id: "demo-map-toys", name: "Wooden Robot Toy Shop", item: "Wooden puzzles", price: "$22" },
] as const;

export const ABOUT = "A neighborhood place. Walk-ins welcome.";

/** Finds a listing's card in the directory by the business's name. */
export const cardFor = (page: Page, name: string) => page.getByRole("article", { name });

export async function openDirectoryFor(page: Page, name: string) {
  await page.goto(`/?q=${encodeURIComponent(name)}`);
  const card = cardFor(page, name);
  await expect(card).toBeVisible();
  return card;
}

/** Verifies the owner through the page itself, reading the code the dev server echoes. */
export async function verifyOnPage(page: Page, email: string) {
  await page.getByLabel("Your email address").fill(email);
  await page.getByRole("button", { name: "Send my code" }).click();
  const code = page.getByLabel("6-digit code");
  await expect(code).toHaveValue(/^\d{6}$/);
  await page.getByRole("button", { name: "Confirm" }).click();
}

/** Signing in as an owner goes straight to the shop's dashboard. */
export async function landOnDashboard(page: Page) {
  await expect(page).toHaveURL(/\/dashboard$/);
}

/** Marks the dashboard's first-visit tour as seen, for tests that aren't about it: it would cover the tabs. */
export const skipTour = (page: Page) => page.addInitScript(() => localStorage.setItem("el.analytics.tour", "done"));

/** Opens a dashboard tab by clicking it. */
export async function openTab(page: Page, name: "Overview" | "Analytics" | "Customers" | "Promotions" | "AI Tools" | "Website" | "Settings") {
  const tab = page.getByRole("tab", { name, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

/** The same thing over the API, for tests that don't need the page. */
export async function verifyOverApi(request: APIRequestContext, businessId: string, email: string) {
  const sent = await request.post("/api/sites/verify/request", { data: { businessId, contact: email } });
  expect(sent.ok()).toBe(true);
  const { devCode } = (await sent.json()) as { devCode: string };
  const confirmed = await request.post("/api/sites/verify/confirm", { data: { businessId, contact: email, code: devCode } });
  expect(confirmed.ok()).toBe(true);
}
