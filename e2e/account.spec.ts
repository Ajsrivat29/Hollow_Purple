import type { Page } from "@playwright/test";

import { expect, openDirectoryFor, openTab, skipTour, test, verifyOverApi, landOnDashboard } from "./helpers";

/**
 * The owner's account against the real app: find your business → enter the
 * code → dashboard, with a real session cookie. Codes are read from the dev
 * echo, which fills the boxes. Each test registers its own demo businesses.
 */
const SAME_ORIGIN = { origin: "http://localhost:3100" };

const boxes = (page: Page) => page.getByRole("textbox", { name: /^Digit \d of 6$/ });
const readCode = async (page: Page) => (await Promise.all((await boxes(page).all()).map((b) => b.inputValue()))).join("");
const wrongFor = (code: string) => `${code.slice(0, 5)}${(Number(code[5]) + 1) % 10}`;

const paste = (page: Page, text: string) =>
  page.getByRole("textbox", { name: "Digit 1 of 6" }).evaluate((el, value) => {
    const data = new DataTransfer();
    data.setData("text", value);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);

/** Past the choice of sign-in method (Google is configured for these tests) to the email form. */
async function askForCode(page: Page, email: string) {
  await page.goto("/account");
  await page.getByRole("button", { name: "Use email code" }).click();
  await page.getByRole("textbox", { name: "Email", exact: true }).fill(email);
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Enter your code" })).toBeVisible();
  await expect(boxes(page).nth(5)).toHaveValue(/^\d$/);
}

test("email → code → dashboard → builder → sign out", async ({ page, request, context }) => {
  await skipTour(page);
  const mine = { id: "demo-mil-books", name: "Paper Lantern Books", email: "books-owner@example.com" };
  const theirs = { id: "demo-mil-market", name: "Fieldstone Market & Provisions", email: "market-owner@example.com" };
  await verifyOverApi(request, mine.id, mine.email);
  await verifyOverApi(request, theirs.id, theirs.email);

  // Reached from the header of the directory.
  await page.goto("/");
  await page.getByRole("banner").getByRole("link", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sign in or sign up" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Continue with Google" })).toBeVisible();
  await page.getByRole("button", { name: "Use email code" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Continue with email" })).toBeVisible();

  // A badly formed email never leaves the page.
  const email = page.getByRole("textbox", { name: "Email", exact: true });
  await email.fill("not-an-email");
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "valid email address" })).toBeVisible();
  await expect(email).toBeFocused();

  await email.fill(mine.email.toUpperCase());
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Enter your code" })).toBeVisible();
  await expect(page.getByText("We emailed a 6-digit code to that address.")).toBeVisible();
  await expect(page.getByRole("button", { name: /Resend code in \d+s/ })).toBeDisabled();
  await expect(boxes(page).nth(5)).toHaveValue(/^\d$/);
  const code = await readCode(page);

  // Typing moves along the boxes; a wrong code says so and empties them.
  await boxes(page).first().focus();
  await page.keyboard.type(wrongFor(code), { delay: 20 });
  expect(await readCode(page)).toBe(wrongFor(code));
  await page.getByRole("button", { name: "Verify code" }).click();
  await expect(page.getByText("That code isn't right. 4 tries left.")).toBeVisible();
  await expect(boxes(page).first()).toBeFocused();
  expect(await readCode(page)).toBe("");

  // Backspace steps back; a pasted code fills every box.
  await page.keyboard.type("12");
  await page.keyboard.press("Backspace");
  await expect(boxes(page).nth(1)).toBeFocused();
  expect(await readCode(page)).toBe("1");
  await paste(page, ` ${code.slice(0, 3)} ${code.slice(3)} `);
  expect(await readCode(page)).toBe(code);

  // A reload (as phones do after a trip to the mail app) stays on the code screen.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Enter your code" })).toBeVisible();
  await paste(page, code);
  await page.getByRole("button", { name: "Verify code" }).click();

  // Straight to this shop's dashboard: this owner's business on every tab, and nothing of the other's.
  await landOnDashboard(page);
  await expect(page.getByRole("heading", { level: 1, name: mine.name })).toBeVisible();
  const card = page.getByRole("article", { name: mine.name });
  await openTab(page, "Settings");
  await expect(card.getByText(mine.email)).toBeVisible();
  await expect(card.getByText("Free", { exact: true })).toBeVisible();
  await expect(card.getByText("Registered", { exact: true })).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(1);
  await openTab(page, "Promotions");
  await expect(card.getByRole("button", { name: "Add a promotion" })).toBeVisible();
  await openTab(page, "Website");
  await expect(card.getByText("Listing views")).toBeVisible();
  await expect(page.getByText(theirs.name)).toHaveCount(0);
  // The account page now leads straight back here.
  await page.goto("/account");
  await landOnDashboard(page);

  const cookie = (await context.cookies()).find((c) => c.name === "el_account");
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax", path: "/" });
  expect(await page.evaluate(() => document.cookie)).not.toContain("el_account");

  // The session opens the website builder for this business, with no second code…
  await openTab(page, "Website");
  await card.getByRole("link", { name: "Improve your listing" }).click();
  await expect(page.getByRole("heading", { level: 1, name: `Tell us about ${mine.name}` })).toBeVisible();
  expect((await page.request.get(`/api/sites/${mine.id}`)).status()).toBe(200);

  // …and for nobody else's, by page or by API: to this account it doesn't exist.
  expect((await page.request.get(`/api/sites/${theirs.id}`)).status()).toBe(404);
  for (const path of ["/api/sites/publish", "/api/sites/takedown"]) {
    expect((await page.request.post(path, { headers: SAME_ORIGIN, data: { businessId: theirs.id } })).status()).toBe(404);
  }
  await page.goto(`/build/${theirs.id}`);
  await expect(page.getByRole("heading", { level: 1, name: "That business isn’t open in your account" })).toBeVisible();

  // Sign out ends the session on the server.
  await page.goto("/dashboard/settings");
  const token = cookie!.value;
  await page.getByRole("main").getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sign in or sign up" })).toBeVisible();
  expect((await page.request.get("/api/account/session")).status()).toBe(401);
  expect((await page.request.get(`/api/sites/${mine.id}`)).status()).toBe(401);
  const replay = await request.get("/api/account/session", { headers: { cookie: `el_account=${token}` } });
  expect(replay.status()).toBe(401);
});

test("a new email signs up with a code and gets a user account, with no dashboard", async ({ page }) => {
  await askForCode(page, "newcomer@example.com");
  await expect(page.getByText("We emailed a 6-digit code to that address.")).toBeVisible();
  await page.getByRole("button", { name: "Verify code" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Your dashboard" })).toBeVisible();
  await expect(page.getByText("newcomer@example.com").first()).toBeVisible();
  await expect(page.getByText("Role: User")).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(0);
  expect((await page.request.get("/api/sites/demo-mil-books")).status()).not.toBe(200);

  await page.getByRole("main").getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("button", { name: "Use email code" }).click();
  await page.getByRole("textbox", { name: "Email", exact: true }).fill("newcomer@example.com");

  // Asking again inside a minute is refused, whoever the email belongs to.
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Please wait before asking for another code." })).toBeVisible();
});

test("sign-in routes refuse other sites, odd requests and second claims", async ({ request }) => {
  const data = { email: "csrf@example.com" };
  expect((await request.post("/api/account/request-code", { data })).status()).toBe(403); // no Origin
  expect((await request.post("/api/account/request-code", { data, headers: { origin: "https://evil.example" } })).status()).toBe(403);
  expect((await request.post("/api/account/verify-code", { data: { ...data, code: "000000" } })).status()).toBe(403);
  expect((await request.post("/api/account/logout", { headers: { origin: "https://evil.example" } })).status()).toBe(403);
  expect((await request.post("/api/account/request-code", { form: data, headers: SAME_ORIGIN })).status()).toBe(415);
  expect((await request.post("/api/account/request-code", { data: { email: "nope" }, headers: SAME_ORIGIN })).status()).toBe(422);

  const sent = await request.post("/api/account/request-code", { data, headers: SAME_ORIGIN });
  expect(sent.status()).toBe(200);
  expect(sent.headers()["cache-control"]).toBe("no-store");
  expect(await sent.json()).toMatchObject({ message: "We emailed a 6-digit code to that address.", resendInSeconds: 60 });

  const session = await request.get("/api/account/session");
  expect(session.status()).toBe(401);
  expect(session.headers()["cache-control"]).toBe("no-store");

  // The routes that change things are guarded the same way, and need a session.
  const promotion = { businessId: "demo-sh-dental", title: "Free", description: "Today.", endsOn: "2027-01-01" };
  expect((await request.post("/api/account/promotions", { data: promotion })).status()).toBe(403);
  expect((await request.post("/api/account/promotions", { data: promotion, headers: SAME_ORIGIN })).status()).toBe(401);
  expect((await request.delete("/api/account/promotions", { data: { businessId: "demo-sh-dental", id: "0".repeat(16) }, headers: SAME_ORIGIN })).status()).toBe(401);
  for (const path of ["/api/account/change-email/request", "/api/account/change-email/confirm"]) {
    const body = { email: "new@example.com", code: "000000" };
    expect((await request.post(path, { data: body, headers: { origin: "https://evil.example" } })).status()).toBe(403);
    expect((await request.post(path, { data: body, headers: SAME_ORIGIN })).status()).toBe(401);
  }

  // A registered business can't be taken over with another email.
  const id = "demo-sh-dental";
  await verifyOverApi(request, id, "dentist@example.com");
  const other = { businessId: id, contact: "intruder@example.com" };
  const asked = await request.post("/api/sites/verify/request", { data: other });
  expect(asked.status()).toBe(409);
  expect(await asked.text()).not.toMatch(/dentist|devCode/);
  expect((await request.post("/api/sites/verify/confirm", { data: { ...other, code: "000000" } })).status()).toBe(400);
});

async function signInThroughPage(page: Page, email: string) {
  await skipTour(page);
  await askForCode(page, email);
  await page.getByRole("button", { name: "Verify code" }).click();
  await landOnDashboard(page);
  await expect(page.getByRole("tab", { name: "Overview" })).toBeVisible();
}

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

test("promotions reach the listing, visits are counted, and the account can move to a new email", async ({ page, request, browser, context }) => {
  const shop = { id: "demo-sh-gelato", name: "Gelateria Nonna Bea", email: "gelato-owner@example.com", next: "gelato-new@example.com" };
  const neighbour = "demo-sh-boutique";
  await verifyOverApi(request, shop.id, shop.email);
  await verifyOverApi(request, neighbour, "boutique-owner@example.com");
  await signInThroughPage(page, shop.email);
  const card = page.getByRole("article", { name: shop.name });
  await openTab(page, "Promotions");

  // Add a promotion; empty fields are caught before anything is sent.
  await card.getByRole("button", { name: "Add a promotion" }).click();
  await expect(card.getByRole("textbox", { name: "Title" })).toBeFocused();
  await card.getByRole("button", { name: "Save promotion" }).click();
  await expect(card.getByText("Fill this in.").first()).toBeVisible();
  await card.getByRole("textbox", { name: "Title" }).fill("Two scoops for one");
  await card.getByRole("textbox", { name: "Details" }).fill("Tuesdays after 6 PM.");
  await card.getByRole("textbox", { name: /^Code/ }).fill("SCOOP2");
  await card.getByLabel("Last day").fill(inDays(10));
  await card.getByRole("button", { name: "Save promotion" }).click();
  const mine = card.getByRole("list", { name: "Your promotions" });
  await expect(mine.getByText("Two scoops for one")).toBeVisible();
  await expect(card.getByRole("button", { name: "Add a promotion" })).toBeFocused();

  // Another owner's business is out of reach with this session.
  const hijack = { businessId: neighbour, title: "Hijacked", description: "No.", endsOn: inDays(10) };
  expect((await page.request.post("/api/account/promotions", { headers: SAME_ORIGIN, data: hijack })).status()).toBe(404);

  // A visitor sees it on the listing, and that visit is counted.
  const visitor = await browser.newContext({ baseURL: "http://localhost:3100" });
  const guest = await visitor.newPage();
  const listing = await openDirectoryFor(guest, shop.name);
  await listing.getByRole("button", { name: shop.name, exact: true }).click();
  const sheet = guest.getByRole("dialog");
  await expect(sheet.getByText("Two scoops for one")).toBeVisible();
  await expect(sheet.getByText("From the owner")).toBeVisible();
  await expect(sheet.getByText("SCOOP2")).toBeVisible();
  const views = async () => ((await (await page.request.get("/api/account/session")).json()) as { account: { businesses: { insights: { listingViews: number } }[] } }).account.businesses[0].insights.listingViews;
  await expect.poll(views).toBeGreaterThanOrEqual(1);

  // Change it, then remove it.
  await card.getByRole("button", { name: "Edit Two scoops for one" }).click();
  await card.getByRole("textbox", { name: "Title" }).fill("Free topping");
  await card.getByRole("button", { name: "Save promotion" }).click();
  await expect(mine.getByText("Free topping")).toBeVisible();
  await card.getByRole("button", { name: "Remove Free topping" }).click();
  await card.getByRole("button", { name: "Yes, remove" }).click();
  await expect(card.getByText("No promotions are showing on your listing.")).toBeVisible();
  await visitor.close();

  // Move the account to a new email.
  await openTab(page, "Settings");
  const old = (await context.cookies()).find((c) => c.name === "el_account")!.value;
  await page.getByRole("button", { name: "Change owner email" }).click();
  await page.getByRole("textbox", { name: "New owner email" }).fill(shop.next);
  await page.getByRole("button", { name: "Send code to new email" }).click();
  await expect(boxes(page).nth(5)).toHaveValue(/^\d$/);
  await page.getByRole("button", { name: "Confirm new email" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Your owner email is changed." })).toBeVisible();
  await expect(card.getByText(shop.next)).toBeVisible();
  await expect(page.getByText(shop.email)).toHaveCount(0);
  expect((await request.get("/api/account/session", { headers: { cookie: `el_account=${old}` } })).status()).toBe(401);
});

test("the screens fit a small phone", async ({ page, request }) => {
  await skipTour(page);
  await page.setViewportSize({ width: 320, height: 700 });
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await page.goto("/account");
  await expect(page.getByRole("banner").getByRole("link", { name: "Sign in" })).toBeVisible();
  expect(await overflow()).toBeLessThanOrEqual(0);
  await verifyOverApi(request, "demo-wo-taqueria", "small-phone@example.com");
  await askForCode(page, "small-phone@example.com");
  expect(await overflow()).toBeLessThanOrEqual(0);

  // The dashboard, with both of the account's forms open.
  await page.getByRole("button", { name: "Verify code" }).click();
  await landOnDashboard(page);
  await expect(page.getByRole("list", { name: "Key numbers" })).toBeVisible();
  await expect.poll(overflow).toBeLessThanOrEqual(0);
  await openTab(page, "Promotions");
  await page.getByRole("button", { name: "Add a promotion" }).click();
  await expect(page.getByRole("textbox", { name: "Title" })).toBeVisible();
  await expect.poll(overflow).toBeLessThanOrEqual(0);
  await openTab(page, "Settings");
  await page.getByRole("button", { name: "Change owner email" }).click();
  await expect(page.getByRole("textbox", { name: "New owner email" })).toBeVisible();
  await expect.poll(overflow).toBeLessThanOrEqual(0);
});
