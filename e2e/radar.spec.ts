import path from "node:path";

import type { Page } from "@playwright/test";

import { createAccountSessions } from "../lib/server/account/session.ts";
import { DEMO_OWNERS } from "../lib/server/analytics/seed.ts";
import { createOtpService, normalizeContact } from "../lib/server/sites/otp.ts";
import type { RadarBoard } from "../lib/radar/types.ts";
import { SEEDED_SITE } from "./global-setup.ts";
import { expect, openTab, test } from "./helpers";

/**
 * Reply Radar against the real app, with the fake AI and a stand-in Google. The
 * first test is the demo script from the README.
 */
const SECRET = "e2e-session-secret-0123456789abcdef0123456789";
const SAME_ORIGIN = { origin: "http://localhost:3100" };
const [MARIA, SAM, PRIYA] = DEMO_OWNERS;

type Owner = (typeof DEMO_OWNERS)[number];

/** A fresh sign-in of the test's own, so nothing another test did to a session matters here. */
async function signIn(page: Page, owner: Owner) {
  const sessions = createAccountSessions({ dir: path.join(process.cwd(), ".e2e-data", "sites", "account-sessions"), secret: SECRET });
  const contactHash = createOtpService({ secret: SECRET, sender: null }).contactHash(normalizeContact(owner.email));
  const value = await sessions.create({ contactHash, email: owner.email, active: owner.businesses[0] });
  await page.context().addCookies([{ name: "el_account", value, url: "http://localhost:3100" }]);
  // The dashboard's first-visit tour has its own test.
  await page.addInitScript(() => localStorage.setItem("el.analytics.tour", "done"));
}

/** Removes whatever an earlier test or run left for this owner. */
async function empty(page: Page) {
  const res = await page.request.delete("/api/radar/data", { headers: SAME_ORIGIN, data: { confirm: "delete" } });
  expect(res.status(), await res.text()).toBe(200);
}

const card = (page: Page, name: string) => page.locator("article[data-message]").filter({ has: page.getByRole("heading", { name: new RegExp(name) }) });
const said = (page: Page, text: RegExp) => expect(page.getByRole("status").filter({ hasText: text })).toBeVisible();

test("the demo: three messages are ranked and answered in under a minute", async ({ page }) => {
  await signIn(page, MARIA);
  await empty(page);

  await page.goto("/dashboard");
  await openTab(page, "Customers");
  await expect(page.getByRole("heading", { level: 1, name: "Hearth & Crumb Bakery" })).toBeVisible();

  const started = Date.now();
  await page.getByRole("button", { name: "Load the three example messages" }).click();
  await page.getByRole("button", { name: "Check now · 3 new" }).click();
  const open = page.getByRole("region", { name: /^To answer/ }).locator("article[data-message]");
  await said(page, /Sorted\. 2 to answer, most pressing first\. 1 looks like spam\./);
  await expect(page.getByRole("heading", { name: "To answer (2)" })).toBeVisible();
  await expect(open.first()).toContainText("reviewer 5/5", { ignoreCase: true });
  await expect(open).toHaveCount(3);
  expect(await open.evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-kind")))).toEqual(["complaint", "lead", "spam"]);
  await expect(page.getByTestId("last-check")).toContainText("sorted by Gemini");

  const complaint = card(page, "Marcus Bell");
  await expect(complaint).toContainText("Drafts never promise it.");
  await expect(complaint.getByTestId("draft")).toContainText("I’m sorry about this");
  const lead = card(page, "Dana Whitfield");
  await expect(lead).toContainText("$450 (they wrote)");
  // Only the most pressing one starts open.
  await expect(lead.getByTestId("draft")).toHaveCount(0);
  await lead.getByRole("button", { name: "Open: Dana Whitfield" }).click();
  await expect(lead.getByTestId("draft")).toContainText("Hi Dana,");
  await expect(lead.getByTestId("draft")).not.toContainText("$");

  // A flagged reply takes a second tap.
  await complaint.getByRole("button", { name: "Send: Marcus Bell" }).click();
  await complaint.getByRole("button", { name: "Send anyway" }).click();
  await said(page, /Marked as answered: Marcus Bell\. It was an example/);
  await lead.getByRole("button", { name: "Send: Dana Whitfield" }).click();
  await lead.getByRole("button", { name: "Send anyway" }).click();
  await said(page, /Marked as answered: Dana Whitfield/);

  const spam = card(page, "Growth Team");
  await expect(spam).toContainText("text aimed at AI tools");
  await expect(spam.getByRole("button", { name: "Send: Growth Team" })).toBeDisabled();
  await spam.getByRole("button", { name: "Dismiss: Growth Team" }).click();
  await expect(page.getByText(/Nothing waiting\./)).toBeVisible();
  expect(Date.now() - started).toBeLessThan(60_000);

  await page.reload();
  await expect(page.getByTestId("average-reply")).toContainText("over 4 replies");
  await page.getByText("Answered and dismissed (5)").click();
  await expect(page.getByText(/example, not emailed/).first()).toBeVisible();
  await empty(page);
});

test("a visitor's message from the website reaches the owner, who edits, snoozes and sends it", async ({ page }) => {
  await signIn(page, SAM);
  await empty(page);
  const published = `/b/${SEEDED_SITE.slug}`;

  const before = await page.request.get(published);
  expect(await before.text()).not.toContain('id="message"');
  expect(before.headers()["content-security-policy"]).toContain("form-action 'none'");

  await page.goto("/dashboard/settings");
  await page.getByRole("button", { name: "Turn the form on" }).click();
  await said(page, /The form is on/);

  await page.goto(published);
  await page.getByLabel("Your name").fill("Omar");
  await page.getByLabel("Email", { exact: true }).fill("omar@example.com");
  await page.getByLabel("Message", { exact: true }).fill("Could I book a haircut for my son?");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("heading", { name: "Message sent" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Omar");

  await page.goto("/account/radar");
  await expect(page).toHaveURL(/\/dashboard\/customers$/);
  const omar = card(page, "Omar");
  await expect(omar).toContainText("Not sorted yet");
  await page.getByRole("button", { name: "Check now · 1 new" }).click();
  await expect(omar).toContainText("AI draft", { ignoreCase: true });
  await expect(omar).toContainText("Booking");

  await omar.getByRole("button", { name: "Edit: Omar" }).click();
  await omar.getByLabel("Your reply").fill("Hi Omar, happy to help. I will look at the book.");
  await omar.getByRole("button", { name: "Save reply" }).click();
  await expect(omar).toContainText("Written by you", { ignoreCase: true });

  await omar.getByRole("button", { name: "Snooze: Omar" }).click();
  await omar.getByRole("button", { name: "Tomorrow 8 AM" }).click();
  await page.getByText("Snoozed (1)").click();
  await omar.getByRole("button", { name: "Wake: Omar" }).click();
  await expect(page.getByRole("region", { name: /^To answer/ }).locator("article[data-message]")).toHaveCount(1);

  // This server has no real mailer, so Send hands the reply to the owner's own app.
  await omar.getByRole("button", { name: "Send: Omar" }).click();
  await expect(omar.getByRole("link", { name: "Open your email app" })).toHaveAttribute("href", /^mailto:omar@example\.com\?subject=.*I%20will%20look/);
  await omar.getByRole("button", { name: "I sent it" }).click();
  await said(page, /Marked as answered: Omar/);

  await page.getByText("Your reply voice").click();
  await page.getByLabel("A short sample of how you write").fill("Hey there!\nThanks for stopping in, we would love to see you.\nCheers,\nSam");
  await page.getByRole("button", { name: "Show what it picks up" }).click();
  await expect(page.getByText("Signs off “Cheers, Sam”")).toBeVisible();
  await page.getByRole("button", { name: "Approve this voice" }).click();
  await expect(page.getByText(/Drafts follow the sample you approved/)).toBeVisible();

  await openTab(page, "Settings");
  await page.getByRole("button", { name: "Turn the form off" }).click();
  await said(page, /The form is off/);
  expect(await (await page.request.get(published)).text()).not.toContain('id="message"');

  await page.getByRole("button", { name: "Delete all Reply Radar data" }).click();
  await page.getByRole("button", { name: "Delete everything" }).click();
  await said(page, /has been deleted/);
  await openTab(page, "Customers");
  await expect(page.getByLabel("A short sample of how you write")).toBeVisible();
});

test("Gmail connects read-only through consent, brings mail in, and disconnects cleanly", async ({ page }) => {
  await signIn(page, PRIYA);
  await empty(page);
  await page.goto("/dashboard/settings");
  await page.getByRole("button", { name: "Connect Gmail" }).click();
  await expect(page.getByRole("heading", { name: "Fake Google sign-in" })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("scope")).toBe("https://www.googleapis.com/auth/gmail.readonly");
  await page.getByLabel("Google email").fill("priya.shop@gmail.com");
  await page.getByRole("button", { name: "Allow" }).click();

  await expect(page.getByText("Gmail is connected, read-only.", { exact: false })).toBeVisible();
  await expect(page).toHaveURL(/\/dashboard\/settings$/);
  await expect(page.getByText("Reading priya.shop@gmail.com", { exact: false })).toBeVisible();
  await openTab(page, "Customers");
  await page.getByRole("button", { name: "Check now" }).click();
  const gina = card(page, "Gina Mailer");
  await expect(gina).toContainText("Gmail");
  await expect(gina).toContainText("Plain draft", { ignoreCase: true });
  await expect(page.getByTestId("last-check")).toContainText("haven’t allowed AI");

  await openTab(page, "Settings");
  await page.getByRole("button", { name: "Disconnect and delete its messages" }).click();
  await said(page, /Gmail disconnected/);
  await expect(page.getByRole("button", { name: "Connect Gmail" })).toBeVisible();
  await openTab(page, "Customers");
  await expect(gina).toHaveCount(0);
  await empty(page);
});

test("fits a small phone, with Send, Edit and Snooze on one thumb-sized row", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, MARIA);
  await empty(page);
  await page.goto("/dashboard/customers");
  const { promise: examplesReady, resolve: releaseExamples } = Promise.withResolvers<void>();
  await page.route("**/api/radar/demo", async (route) => {
    await examplesReady;
    await route.continue();
  }, { times: 1 });
  try {
    await page.getByRole("button", { name: "Load the three example messages" }).click();
    await expect(page.getByRole("button", { name: "Check now", exact: true })).toBeDisabled();
  } finally {
    releaseExamples();
  }
  await page.getByRole("button", { name: "Check now · 3 new" }).click();
  const lead = card(page, "Dana Whitfield");
  await lead.getByRole("button", { name: "Open: Dana Whitfield" }).click();
  await expect(lead).toContainText("AI draft", { ignoreCase: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  const boxes = await Promise.all([/^Send:/, /^Edit:/, /^Snooze:/].map(async (name) => (await lead.getByRole("button", { name }).boundingBox())!));
  for (const b of boxes) expect(b.height).toBeGreaterThanOrEqual(44);
  expect(new Set(boxes.map((b) => Math.round(b.y))).size).toBe(1);
  await empty(page);
});

test("another owner, another site and a stranger get nowhere", async ({ page, browser, request }) => {
  await signIn(page, MARIA);
  await empty(page);
  const added = await page.request.post("/api/radar/messages", { headers: SAME_ORIGIN, data: { message: "Do you cater? Private to the bakery.", replyTo: "lee@example.com" } });
  expect(added.status()).toBe(200);
  const mine = ((await added.json()) as { board: RadarBoard }).board.open[0];

  const other = await browser.newContext();
  const sam = await other.newPage();
  await signIn(sam, SAM);
  expect(await (await sam.request.get("/api/radar")).text()).not.toContain("Private to the bakery");
  expect((await sam.request.post("/api/radar/send", { headers: SAME_ORIGIN, data: { id: mine.id, version: mine.version, confirmed: true } })).status()).toBe(404);
  expect((await sam.request.patch("/api/radar/messages", { headers: SAME_ORIGIN, data: { id: mine.id, action: "dismiss" } })).status()).toBe(404);
  expect((await sam.request.delete("/api/radar/messages", { headers: SAME_ORIGIN, data: { id: mine.id } })).status()).toBe(404);
  expect((await sam.request.get(`/api/radar?businessId=${MARIA.businesses[0]}`)).status()).toBe(404);
  await other.close();

  // A page elsewhere can't act with the owner's cookie.
  expect((await page.request.post("/api/radar/send", { data: { id: mine.id, version: mine.version } })).status()).toBe(403);
  expect((await page.request.post("/api/radar/check", { headers: { origin: "https://elsewhere.example" }, data: {} })).status()).toBe(403);
  expect((await page.request.post(`/b/${SEEDED_SITE.slug}/contact`, { headers: { origin: "https://elsewhere.example" }, form: { name: "x" } })).status()).toBe(403);
  expect((await request.get("/api/radar")).status()).toBe(401);
  await empty(page);
});
