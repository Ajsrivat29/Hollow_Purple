/**
 * Amicable, the assistant from the other half of the merge, against the fake AI:
 * it answers in the chat, and "take a note" goes to the same Voice Inbox as typing there.
 */
import path from "node:path";

import type { Page } from "@playwright/test";

import { createAccountSessions } from "../lib/server/account/session.ts";
import { DEMO_OWNERS } from "../lib/server/analytics/seed.ts";
import { createOtpService, normalizeContact } from "../lib/server/sites/otp.ts";
import type { VoiceInbox } from "../lib/voice/types.ts";
import { expect, panel, test } from "./helpers";

const SECRET = "e2e-session-secret-0123456789abcdef0123456789";
const SAME_ORIGIN = { origin: "http://localhost:3100" };
const PRIYA = DEMO_OWNERS[2];

async function signIn(page: Page) {
  const sessions = createAccountSessions({ dir: path.join(process.cwd(), ".e2e-data", "sites", "account-sessions"), secret: SECRET });
  const contactHash = createOtpService({ secret: SECRET, sender: null }).contactHash(normalizeContact(PRIYA.email));
  const value = await sessions.create({ contactHash, email: PRIYA.email, active: PRIYA.businesses[0] });
  await page.context().addCookies([{ name: "el_account", value, url: "http://localhost:3100" }]);
}

async function emptyVoiceInbox(page: Page) {
  const res = await page.request.get("/api/voice");
  expect(res.status(), await res.text()).toBe(200);
  for (const entry of ((await res.json()) as { inbox: VoiceInbox }).inbox.entries) {
    expect((await page.request.delete("/api/voice", { headers: SAME_ORIGIN, data: { entryId: entry.id } })).status()).toBe(200);
  }
}

test("Amicable answers in the chat, and “take a note” lands in the Voice Inbox", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("el.analytics.tour", "done"));
  await signIn(page);
  await emptyVoiceInbox(page);

  await page.goto("/dashboard/assistant");
  await expect(page.getByRole("heading", { level: 1, name: "Amicable" })).toBeVisible();
  const ask = page.locator("#ask");
  const reply = page.locator(".msg.ai:not(.muted)").last();

  await ask.fill("How are things today?");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(reply).toContainText("Here's where things stand");

  await ask.fill("take a note, the back door lock is sticking, call the locksmith tomorrow");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(reply).toContainText("Voice Inbox");
  await reply.getByRole("link", { name: /Saved your note to the Voice Inbox/ }).click();

  await expect(page).toHaveURL(/\/dashboard\/ai-tools\/voice$/);
  await expect(panel(page)).toContainText("the back door lock is sticking");
  await emptyVoiceInbox(page);
});
