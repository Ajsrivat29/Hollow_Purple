import path from "node:path";

import type { Page } from "@playwright/test";

import { createAccountSessions } from "../lib/server/account/session.ts";
import { DEMO_OWNERS } from "../lib/server/analytics/seed.ts";
import { createOtpService, normalizeContact } from "../lib/server/sites/otp.ts";
import type { SubmitOutcome, VoiceInbox } from "../lib/voice/types.ts";
import { expect, openTab, test } from "./helpers";

/**
 * Voice Inbox against the real app, with the fake AI and a stand-in for the
 * browser's speech recogniser. The first test is the demo script from the README.
 */
const SECRET = "e2e-session-secret-0123456789abcdef0123456789";
const SAME_ORIGIN = { origin: "http://localhost:3100" };
const [MARIA, SAM] = DEMO_OWNERS;

/** What the baker says, the way a recogniser hands it over: one phrase per pause, no full stops. */
const SPOKEN = [
  "we sold out of sourdough by noon today",
  "Mrs. Alvarez called asking about catering for her office party her number is 973-555-0142",
  "order more flour from the supplier tomorrow",
  "and remind me to prep extra starter tonight",
];

/** A fresh sign-in of the test's own, so nothing another test did to a session matters here. */
async function sessionFor(owner: (typeof DEMO_OWNERS)[number]) {
  const sessions = createAccountSessions({ dir: path.join(process.cwd(), ".e2e-data", "sites", "account-sessions"), secret: SECRET });
  const contactHash = createOtpService({ secret: SECRET, sender: null }).contactHash(normalizeContact(owner.email));
  return sessions.create({ contactHash, email: owner.email, active: owner.businesses[0] });
}

async function signIn(page: Page, owner: (typeof DEMO_OWNERS)[number]) {
  await page.context().addCookies([{ name: "el_account", value: await sessionFor(owner), url: "http://localhost:3100" }]);
}

/** Like Chrome, only one recogniser has the microphone: starting another aborts the first. */
async function fakeMicrophone(page: Page, phrases: string[]) {
  await page.addInitScript((said) => {
    let holder: { id: number; abort: () => void } | null = null;
    let made = 0;
    class Recognizer {
      id = ++made;
      onresult: ((event: unknown) => void) | null = null;
      onerror: ((event: { error: string }) => void) | null = null;
      onend: (() => void) | null = null;
      start() {
        if (holder && holder.id !== this.id) holder.abort();
        holder = {
          id: this.id,
          abort: () =>
            void setTimeout(() => {
              this.onerror?.({ error: "aborted" });
              this.onend?.();
            }, 10),
        };
        const hear = (transcript: string, isFinal: boolean) => this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript }], { isFinal })] });
        setTimeout(() => hear(said[0].slice(0, 22), false), 100);
        said.forEach((phrase, i) => setTimeout(() => hear(phrase, true), 700 + i * 150));
      }
      stop() {
        if (holder?.id === this.id) holder = null;
        setTimeout(() => this.onend?.(), 20);
      }
      abort() {
        if (holder?.id === this.id) holder = null;
      }
    }
    Object.assign(window, { SpeechRecognition: Recognizer, webkitSpeechRecognition: Recognizer });
  }, phrases);
}

const noMicrophone = (page: Page) =>
  page.addInitScript(() => Object.assign(window, { SpeechRecognition: undefined, webkitSpeechRecognition: undefined }));

/** Removes whatever notes an earlier test or run left for this owner. */
async function empty(page: Page) {
  const res = await page.request.get("/api/voice");
  expect(res.status(), await res.text()).toBe(200);
  for (const entry of ((await res.json()) as { inbox: VoiceInbox }).inbox.entries) {
    expect((await page.request.delete("/api/voice", { headers: SAME_ORIGIN, data: { entryId: entry.id } })).status()).toBe(200);
  }
}

test("the demo: a baker speaks and has four outputs to approve in under a minute", async ({ page }) => {
  await fakeMicrophone(page, SPOKEN);
  // The dashboard's first-visit tour has its own test.
  await page.addInitScript(() => localStorage.setItem("el.analytics.tour", "done"));
  await signIn(page, MARIA);
  await empty(page);

  await page.goto("/dashboard");
  await openTab(page, "AI Tools");
  await page.getByRole("link", { name: /Voice Inbox/ }).click();
  await expect(page).toHaveURL(/\/dashboard\/ai-tools\/voice$/);
  await expect(page.getByRole("tab", { name: "AI Tools" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { level: 1, name: "Hearth & Crumb Bakery" })).toBeVisible();

  const started = Date.now();
  // By keyboard alone: Enter starts the mic, Escape stops it.
  const mic = page.getByRole("button", { name: "Tap to talk" });
  await mic.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("captions")).toContainText("Live captions");
  await expect(page.getByTestId("captions")).toContainText("we sold out");
  const box = page.getByLabel("Your note");
  await expect(box).toHaveValue(/prep extra starter tonight\.$/);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Tap to talk" })).toBeVisible();
  await expect(box).toHaveValue(/^We sold out of sourdough by noon today\. Mrs\. Alvarez/);
  await page.getByRole("button", { name: "Sort this out" }).click();

  const todo = page.getByRole("region", { name: "To-do list" });
  const supply = page.getByRole("region", { name: "Restock and supplies" });
  const replies = page.getByRole("region", { name: "Replies to send" });
  const post = page.getByRole("region", { name: "Post for tomorrow" });
  for (const section of [todo, supply, replies, post]) await expect(section).toBeVisible();
  expect(Date.now() - started).toBeLessThan(60_000);

  await expect(todo.getByRole("article").first()).toContainText("Call Mrs. Alvarez about catering");
  await expect(todo.getByRole("article").first()).toContainText("high priority", { ignoreCase: true });
  await expect(todo.getByRole("article").first()).toContainText("973-555-0142");
  await expect(supply).toContainText("Sold out by noon today.");
  await expect(replies).toContainText("Hi Mrs. Alvarez");
  await expect(post).toContainText("Sourdough sold out today.");
  await expect(post).not.toContainText("Alvarez");
  // The tab behind this one is kept, with its own "AI generated" line.
  await expect(page.getByText(/AI generated · planned by Gemini/).filter({ visible: true })).toBeVisible();

  // Approve, edit, dismiss. Nothing is posted: approving only offers a copy.
  await post.getByRole("button", { name: "Approve: Post for tomorrow" }).click();
  await expect(post).toContainText("Nothing has been posted");
  await expect(post.getByRole("button", { name: "Copy: Post for tomorrow" })).toBeVisible();

  await replies.getByRole("button", { name: "Edit: Reply to Mrs. Alvarez" }).click();
  await replies.getByLabel("Reply", { exact: true }).fill("Hi Mrs. Alvarez, I will ring you this afternoon.");
  await replies.getByRole("button", { name: "Save changes" }).click();
  await expect(replies).toContainText("I will ring you this afternoon.");
  await expect(replies).toContainText("Edited by you", { ignoreCase: true });

  await supply.getByRole("button", { name: "Dismiss: Flour" }).click();
  await expect(supply).toContainText("Dismissed:");

  await page.reload();
  await expect(post).toContainText("Approved.");
  await expect(replies).toContainText("I will ring you this afternoon.");
  await expect(supply.getByRole("button", { name: "Bring back: Flour" })).toBeVisible();

  await page.getByRole("button", { name: /^Delete the note from/ }).click();
  await page.getByRole("button", { name: "Delete note" }).click();
  await expect(page.getByText("Note deleted.")).toBeVisible();
  await expect(page.getByText(/No notes yet/)).toBeVisible();
});

test("a second mic takes over cleanly from the first", async ({ page }) => {
  await fakeMicrophone(page, ["the thing from before needs doing"]);
  await signIn(page, SAM);
  await empty(page);
  await page.goto("/account/voice");
  await expect(page).toHaveURL(/\/dashboard\/ai-tools\/voice$/);
  await page.getByLabel("Your note").fill("the thing from before needs doing");
  await page.getByRole("button", { name: "Sort this out" }).click();
  await expect(page.getByRole("heading", { name: "One quick question" })).toBeVisible();

  await page.getByRole("button", { name: "Tap to talk" }).click();
  await page.getByRole("button", { name: "Tap to answer" }).click();
  await expect(page.getByRole("textbox", { name: "Your answer" })).toHaveValue("The thing from before needs doing.");
  // The first has let go and stays let go; only the second is listening.
  await expect(page.getByRole("button", { name: "Tap to talk" })).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("button", { name: "Stop recording" })).toHaveCount(1);
  await page.getByRole("button", { name: "Stop recording" }).click();
  await expect(page.getByRole("button", { name: "Tap to answer" })).toBeVisible();
  await empty(page);
});

test("typing works without a microphone: a friendly retry, then one question", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await noMicrophone(page);
  await signIn(page, SAM);
  await empty(page);
  await page.goto("/dashboard/ai-tools/voice");
  await expect(page.getByText("This browser can’t turn speech into text. Type your note instead.")).toBeVisible();

  const box = page.getByLabel("Your note");
  await box.fill("um uh um");
  await page.getByRole("button", { name: "Sort this out" }).click();
  await expect(page.getByText(/background noise/)).toBeVisible();
  await expect(box).toHaveValue("um uh um");

  await box.fill("the thing from before needs doing");
  await page.getByRole("button", { name: "Sort this out" }).click();
  await expect(page.getByRole("heading", { name: "One quick question" })).toBeVisible();
  await page.getByRole("textbox", { name: "Your answer" }).fill("restock the shampoo");
  await page.getByRole("button", { name: "Send answer" }).click();
  await expect(page.getByRole("region", { name: "To-do list" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: /^Note from/ }).first()).toBeFocused();
  await expect(page.getByRole("heading", { name: "One quick question" })).toHaveCount(0);

  // Nothing spills sideways on a small phone, and Approve, Edit and Dismiss are thumb sized on one row.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  const item = page.getByRole("region", { name: "To-do list" }).getByRole("article").first();
  const boxes = await Promise.all([/^Approve:/, /^Edit:/, /^Dismiss:/].map(async (name) => (await item.getByRole("button", { name }).boundingBox())!));
  for (const b of boxes) expect(b.height).toBeGreaterThanOrEqual(44);
  expect(new Set(boxes.map((b) => Math.round(b.y))).size).toBe(1);
  for (const icon of await item.locator("button svg").all()) expect((await icon.boundingBox())!.width).toBeGreaterThanOrEqual(15);
  const bin = page.getByRole("button", { name: /^Delete the note from/ }).first();
  expect((await bin.locator("svg").boundingBox())!.width).toBeGreaterThanOrEqual(15);

  // Deleting asks first, with the safe choice focused; Escape backs out.
  await bin.click();
  await expect(page.getByRole("button", { name: "Keep it" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("group", { name: "Delete this note?" })).toHaveCount(0);
  await expect(bin).toBeFocused();
});

test("one owner can't reach another's notes, and only this site can change them", async ({ playwright, request }) => {
  const as = async (owner: (typeof DEMO_OWNERS)[number]) => ({ ...SAME_ORIGIN, cookie: `el_account=${await sessionFor(owner)}` });
  const maria = await as(MARIA);
  const sam = await as(SAM);

  const made = await request.post("/api/voice", { headers: maria, data: { transcript: "We sold out of sourdough today. Order more flour.", source: "typed" } });
  expect(made.status(), await made.text()).toBe(200);
  expect(made.headers()["cache-control"]).toBe("no-store");
  const outcome = (await made.json()) as Extract<SubmitOutcome, { outcome: "entry" }>;
  const entryId = outcome.entry.id;
  const itemId = outcome.entry.items[0].id;

  const samsList = await request.get("/api/voice", { headers: sam });
  expect(await samsList.text()).not.toMatch(/sourdough|Hearth/);
  expect((await request.patch("/api/voice/items", { headers: sam, data: { entryId, itemId, action: "approve" } })).status()).toBe(404);
  expect((await request.delete("/api/voice", { headers: sam, data: { entryId } })).status()).toBe(404);
  expect((await request.post("/api/voice/answer", { headers: sam, data: { entryId, answer: "order flour" } })).status()).toBe(404);

  for (const url of ["/api/voice?businessId=demo-liv-bakery", "/api/voice?business_id=demo-liv-bakery"]) expect((await request.get(url, { headers: sam })).status(), url).toBe(404);
  expect((await request.post("/api/voice", { headers: sam, data: { transcript: "Order flour please", businessId: "demo-liv-bakery" } })).status()).toBe(404);

  // Signed out, and from another site.
  const stranger = await playwright.request.newContext({ baseURL: "http://localhost:3100" });
  expect((await stranger.get("/api/voice")).status()).toBe(401);
  expect((await stranger.post("/api/voice", { headers: SAME_ORIGIN, data: { transcript: "Order flour please" } })).status()).toBe(401);
  await stranger.dispose();
  const elsewhere = { ...maria, origin: "https://evil.example.com" };
  expect((await request.post("/api/voice", { headers: elsewhere, data: { transcript: "Order flour please" } })).status()).toBe(403);
  expect((await request.patch("/api/voice/items", { headers: elsewhere, data: { entryId, itemId, action: "approve" } })).status()).toBe(403);
  expect((await request.delete("/api/voice", { headers: { cookie: maria.cookie }, data: { entryId } })).status()).toBe(403);

  const mine = (await (await request.get("/api/voice", { headers: maria })).json()) as { inbox: VoiceInbox };
  expect(mine.inbox.entries[0].items[0].status).toBe("pending");
  expect((await request.delete("/api/voice", { headers: maria, data: { entryId } })).status()).toBe(200);
});
