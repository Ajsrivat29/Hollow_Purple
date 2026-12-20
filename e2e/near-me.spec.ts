/**
 * "Near me", "open when you arrive" and "Good to know" in the real app, with the
 * browser's location set to a spot in Livingston.
 */
import { expect, test, cardFor } from "./helpers";

const HERE = { latitude: 40.787, longitude: -74.3265 };

test.describe("with location allowed", () => {
  test.use({ geolocation: HERE, permissions: ["geolocation"] });

  test("sorts by distance, shows trips and arrival, and keeps the location out of web addresses", async ({ page }) => {
    const searches: { url: string; near: string | undefined }[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/api/search?")) searches.push({ url: r.url(), near: r.headers()["x-near"] });
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Near me" }).click();
    await expect(page.getByLabel("Sort results")).toHaveValue("distance");
    const first = page.getByRole("article").first();
    await expect(first).toContainText("Hearth & Crumb Bakery");
    await expect(first).toContainText("<0.1 mi away · ≈ 1 min drive · ≈ 1 min walk");
    // The demo hours depend on the time of day, so any of the answers is right.
    await expect(first).toContainText(/when you arrive|before you get there|after you arrive|by the time you arrive/);
    expect(searches.at(-1)?.near).toBe("40.787,-74.326");
    expect(searches.every((s) => !s.url.includes("40.787"))).toBe(true);
    expect(page.url()).not.toContain("40.787");

    await page.getByRole("button", { name: "Near me" }).click();
    await expect(page.getByLabel("Sort results")).toHaveValue("rating");
    await expect(page.getByText("mi away")).toHaveCount(0);
  });
});

test("says why when location is blocked", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Near me" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Location is blocked for this site." })).toBeVisible();
});

test("shows what a listing states under Good to know, including a lack of access", async ({ page }) => {
  await page.goto("/");
  await cardFor(page, "Paper Lantern Books").getByRole("button", { name: "Paper Lantern Books", exact: true }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("heading", { name: "Good to know" })).toBeVisible();
  await expect(sheet.getByText("Not wheelchair accessible")).toBeVisible();
});
