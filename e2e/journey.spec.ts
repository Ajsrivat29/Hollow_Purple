import { ABOUT, BUSINESSES, cardFor, expect, openDirectoryFor, test, verifyOnPage } from "./helpers";

/**
 * The whole owner journey, once per business category:
 *   map badge → claim (one-time code) → details → generate → review →
 *   publish → the page is live and the map links to it → take it down, and the
 *   map doesn't invite anyone to set it up again.
 */
for (const biz of BUSINESSES) {
  test(`${biz.category}: badge → claim → generate → publish → link on the map → take down`, async ({ page, request }) => {
    test.setTimeout(240_000);

    /* 1. The directory offers a free website. */
    const card = await openDirectoryFor(page, biz.name);
    const badge = card.getByRole("link", { name: `Get a free website for ${biz.name}` });
    await expect(badge).toBeVisible();
    await badge.click();

    /* 2. Claim: confirm the email with a one-time code. */
    await expect(page.getByRole("heading", { level: 1, name: `A free website for ${biz.name}` })).toBeVisible();
    if (biz.category === "restaurant") {
      await page.route(`**/api/sites/${biz.id}`, (route) => route.fulfill({
        status: 503,
        json: { error: { code: "UPSTREAM_ERROR", message: "The saved website could not load." } },
      }), { times: 1 });
    }
    await verifyOnPage(page, `owner+${biz.category}@example.com`);
    if (biz.category === "restaurant") {
      await expect(page.getByRole("heading", { name: "The website builder couldn’t load" })).toBeVisible();
      await expect(page.getByLabel("Business name")).toHaveCount(0);
      await page.getByRole("button", { name: "Try again" }).click();
    }

    /* 3. Details are prefilled from the listing; add what the owner offers. */
    await expect(page.getByRole("heading", { level: 1, name: `Tell us about ${biz.name}` })).toBeVisible();
    await expect(page.getByLabel("Business name")).toHaveValue(biz.name);
    await expect(page.getByLabel("Phone")).toHaveValue(/\(973\) 555-\d{4}/);
    await page.getByLabel("Tell customers about your business").fill(ABOUT);
    await page.getByRole("button", { name: "Add an item" }).click();
    await page.getByLabel("Item 1 name").fill(biz.item);
    if (biz.price) await page.getByRole("textbox", { name: /^Price/ }).fill(biz.price);

    /* 4. Generate and review. */
    await page.getByRole("button", { name: "Build my website" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Review your website" })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText("Every check passed")).toBeVisible();

    const frame = page.locator('iframe[title="Preview of your website"]');
    await expect(frame).toHaveAttribute("sandbox", ""); // no scripts, forms or navigation in the preview
    const preview = page.frameLocator('iframe[title="Preview of your website"]');
    await expect(preview.getByRole("heading", { level: 1 })).toContainText(biz.name);
    await expect(preview.getByText(biz.item)).toBeVisible();
    if (biz.price) await expect(preview.getByText(biz.price, { exact: true })).toBeVisible();
    await expect(preview.getByText(ABOUT).first()).toBeVisible();

    /* 5. Publish. */
    await page.getByRole("button", { name: "Publish my website" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Your website is live" })).toBeVisible();
    const visit = page.getByRole("link", { name: "Visit your website" });
    const url = (await visit.getAttribute("href"))!;
    expect(url).toMatch(/^\/b\/[a-z0-9-]+-[a-z0-9]{4}$/);

    /* 6. The published page: correct content, strict headers, no scripts. */
    const raw = await request.get(url);
    expect(raw.status()).toBe(200);
    const headers = raw.headers();
    expect(headers["content-security-policy"]).toContain("default-src 'none'");
    expect(headers["content-security-policy"]).not.toMatch(/script-src/);
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-robots-tag"]).toBeUndefined(); // published pages may be indexed
    const html = await raw.text();
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);

    await page.goto(url);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(biz.name);
    await expect(page.getByRole("link", { name: /\(973\) 555-\d{4}/ }).first()).toHaveAttribute("href", /^tel:\+1973555\d{4}$/);
    await expect(page.getByText(ABOUT).first()).toBeVisible();
    expect(await page.locator("script").count()).toBe(0);

    /* 7. Back on the map, the business now links to its new site. */
    const updated = await openDirectoryFor(page, biz.name);
    await expect(updated.getByRole("link", { name: `${biz.name} website (opens in a new tab)` })).toHaveAttribute("href", url);
    await expect(updated.getByRole("link", { name: /Get a free website/ })).toHaveCount(0);

    /* 8. Take it down: the page is gone, and the activated business isn't offered a site again. */
    await page.goto(`/build/${biz.id}`);
    await expect(page.getByRole("heading", { level: 1, name: "Your website is live" })).toBeVisible();
    await page.getByRole("button", { name: "Take it down" }).click();
    await page.getByRole("button", { name: "Yes, take it down" }).click();
    await expect(page.getByRole("heading", { name: "Your page is offline" })).toBeVisible();
    await expect.poll(async () => (await request.get(url)).status()).toBe(410);
    const after = await openDirectoryFor(page, biz.name);
    await expect(after.getByRole("link", { name: /Get a free website/ })).toHaveCount(0);
    await expect(cardFor(page, biz.name).getByRole("link", { name: /website \(opens in a new tab\)/ })).toHaveCount(0);
  });
}
