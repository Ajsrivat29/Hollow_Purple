import { SEEDED_DRAFT } from "./global-setup";
import { ABOUT, expect, openDirectoryFor, test, verifyOnPage, verifyOverApi } from "./helpers";

test.describe("unclaimed drafts", () => {
  test("a draft is labelled, hidden from search engines, and can be opted out of", async ({ page, request }) => {
    const url = `/b/${SEEDED_DRAFT.slug}`;
    const raw = await request.get(url);
    expect(raw.status()).toBe(200);
    expect(raw.headers()["x-frame-options"]).toBe("DENY");
    expect(raw.headers()["content-security-policy"]).toMatch(/^default-src 'none';/);
    expect(raw.headers()["x-robots-tag"]).toContain("noindex");
    expect(await raw.text()).toContain('content="noindex,nofollow"');

    await page.goto(url);
    await expect(page.getByRole("note")).toContainText("Unclaimed draft");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(SEEDED_DRAFT.name);
    await expect(page.getByRole("link", { name: "Is this your business? Claim it" })).toHaveAttribute("href", `/build/${SEEDED_DRAFT.businessId}`);

    // A draft is not the business's website on the map, and with a page already made nobody is invited to make another.
    const card = await openDirectoryFor(page, SEEDED_DRAFT.name);
    await expect(card.getByRole("link", { name: /Get a free website|website \(opens in a new tab\)/ })).toHaveCount(0);

    await page.goto(url);
    await page.getByRole("link", { name: "Remove this page" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Remove this draft page?" })).toBeVisible();
    await page.getByRole("button", { name: "Remove this page" }).click();
    await expect(page.getByText("This page has been removed")).toBeVisible();

    expect((await request.get(url)).status()).toBe(410);
    await page.goto(url);
    await expect(page.getByRole("heading", { name: "This page has been removed" })).toBeVisible();
  });
});

test.describe("only the verified owner can act", () => {
  test("every owner action is refused without verification", async ({ request }) => {
    const id = "demo-ros-grocer";
    const attempts = [
      request.post("/api/sites/generate", { data: { businessId: id, facts: { businessName: "X", category: "retail" } } }),
      request.post("/api/sites/publish", { data: { businessId: id } }),
      request.post("/api/sites/takedown", { data: { businessId: id } }),
      request.put("/api/sites/save", { data: { businessId: id } }),
      request.post("/api/sites/regenerate", { data: { businessId: id, section: "hero" } }),
      request.get(`/api/sites/${id}`),
    ];
    for (const res of await Promise.all(attempts)) expect(res.status()).toBe(401);
  });

  test("a second browser cannot use someone else's verification", async ({ request, playwright, baseURL }) => {
    const id = "demo-ros-grocer";
    await verifyOverApi(request, id, "someone@example.com");
    expect((await request.get(`/api/sites/${id}`)).status()).toBe(200);
    const stranger = await playwright.request.newContext({ baseURL });
    expect((await stranger.get(`/api/sites/${id}`)).status()).toBe(401);
    await stranger.dispose();
  });

  test("a verified owner of one business cannot touch another", async ({ request }) => {
    await verifyOverApi(request, "demo-ros-deli", "other-business@example.com");
    const res = await request.post("/api/sites/publish", { data: { businessId: "demo-mil-nails" } });
    expect(res.status()).toBe(401);
  });

  test("cross-site requests are refused even with a valid session", async ({ request }) => {
    await verifyOverApi(request, "demo-ros-florist", "cross-site@example.com");
    const res = await request.post("/api/sites/takedown", {
      headers: { origin: "https://evil.example" },
      data: { businessId: "demo-ros-florist" },
    });
    expect(res.status()).toBe(403);
  });

  test("a wrong code does not verify", async ({ request }) => {
    // A listing no other test claims: a claimed one answers 409 before any code is checked.
    const id = "demo-liv-urgent";
    const sent = await request.post("/api/sites/verify/request", { data: { businessId: id, contact: "wrongcode@example.com" } });
    expect(sent.ok(), `${sent.status()} ${await sent.text()}`).toBe(true);
    const { devCode } = await sent.json() as { devCode: string };
    const code = devCode === "000000" ? "111111" : "000000";
    const res = await request.post("/api/sites/verify/confirm", { data: { businessId: id, contact: "wrongcode@example.com", code } });
    expect(res.status()).toBe(400);
    expect((await request.get(`/api/sites/${id}`)).status()).toBe(401);
  });
});

test.describe("content safety", () => {
  test("hostile text from an owner is shown as text, never run", async ({ request, page }) => {
    const id = "demo-map-ramen";
    await verifyOverApi(request, id, "xss@example.com");
    const hostile = `<script>window.__pwned=1</script> & "Greens"`;
    const gen = await request.post("/api/sites/generate", {
      data: { businessId: id, facts: { businessName: hostile, category: "retail", about: "<img src=x onerror=window.__pwned=1>", phone: "973-555-0127" } },
    });
    expect(gen.status()).toBe(200);
    const pub = await request.post("/api/sites/publish", { data: { businessId: id } });
    expect(pub.status()).toBe(200);
    const { url } = (await pub.json()) as { url: string };

    const html = await (await request.get(url)).text();
    expect(html).not.toContain("<script>window");
    expect(html).not.toMatch(/<img[^>]*onerror/i);
    expect(html).toContain("&lt;script&gt;window.__pwned=1&lt;/script&gt;");

    let dialogs = 0;
    page.on("dialog", () => dialogs++);
    await page.goto(url);
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
    expect(await page.locator("script").count()).toBe(0);
    expect(dialogs).toBe(0);
    await request.post("/api/sites/takedown", { data: { businessId: id } });
  });

  test("uploads accept real photos and refuse anything else", async ({ request }) => {
    const id = "demo-map-vet";
    await verifyOverApi(request, id, "uploads@example.com");
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    const upload = (name: string, mimeType: string, buffer: Buffer) =>
      request.post("/api/sites/upload", { multipart: { businessId: id, file: { name, mimeType, buffer } } });

    const ok = await upload("shop.png", "image/png", png);
    expect(ok.status()).toBe(201);
    const { url } = (await ok.json()) as { url: string };
    const served = await request.get(url);
    expect(served.status()).toBe(200);
    expect(served.headers()["content-type"]).toBe("image/png");
    expect(served.headers()["content-security-policy"]).toContain("sandbox");

    expect((await upload("evil.svg", "image/svg+xml", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).status()).toBe(415);
    expect((await upload("page.png", "image/png", Buffer.from("<html><script>alert(1)</script></html>"))).status()).toBe(415);
    expect((await upload("liar.jpg", "image/jpeg", png)).status()).toBe(415);
    expect((await upload("huge.png", "image/png", Buffer.concat([png, Buffer.alloc(2 * 1024 * 1024)]))).status()).toBe(413);
  });
});

test.describe("publishing is blocked while a check fails", () => {
  test("invented claims stop the page from going live", async ({ page }) => {
    test.setTimeout(240_000);
    const name = "Fresh Fold Laundromat";
    const card = await openDirectoryFor(page, name);
    await card.getByRole("link", { name: `Get a free website for ${name}` }).click();
    await verifyOnPage(page, "blocked@example.com");

    await expect(page.getByRole("heading", { level: 1, name: `Tell us about ${name}` })).toBeVisible();
    // The fake AI invents an award whenever the about text contains this marker.
    await page.getByLabel("Tell customers about your business").fill(`${ABOUT} MOCK_ALWAYS_BAD`);
    await page.getByRole("button", { name: "Build my website" }).click();

    await expect(page.getByRole("heading", { level: 1, name: "Review your website" })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/things? needs? fixing before you can publish/)).toBeVisible();
    await expect(page.getByText(/award or honour/i).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Publish my website" })).toBeDisabled();

    // Fix the wording by hand and re-check: publishing unlocks.
    await page.getByLabel("Line under the headline").fill("See what we offer and when we are open.");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Every check passed")).toBeVisible();
    await expect(page.getByRole("button", { name: "Publish my website" })).toBeEnabled();
  });
});
