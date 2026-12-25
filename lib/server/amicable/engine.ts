/**
 * Amicable's server, running inside this one. It never listens on a port: the
 * only way in is `app.inject`, from the door in service.ts, which has already
 * decided who is asking and for which business.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdir } from "node:fs/promises";
import path from "node:path";

import { AI } from "../../../amicable-embedded/server/ai/client";
import { buildApp } from "../../../amicable-embedded/server/app";
import { openDb } from "../../../amicable-embedded/server/db";
import { Mailer as AmicableMailer } from "../../../amicable-embedded/server/mailer";
import { Services, type NoteResult } from "../../../amicable-embedded/server/services";
import type { Mailer } from "../mail/mailer.ts";
import { createPersistence } from "./persist.ts";

/** Whose request is being handled, for things Amicable does without passing it along. */
export interface CallContext {
  /** Where answers to anything emailed should go: the owner, or nobody for a customer's own request. */
  replyTo: string | null;
  /** False once the business has sent its share of email for now. */
  maySend: () => Promise<boolean>;
  /** Puts words the owner said into their Voice Inbox. Absent for a customer's request. */
  takeNote?: (words: string) => Promise<NoteResult>;
}

export const callContext = new AsyncLocalStorage<CallContext>();

/**
 * Requests on their way in, by a one-time id the door puts in CALL_HEADER. The
 * context set around `inject` doesn't reliably reach a handler: the body is read
 * through stream events that run outside it. So the handler's own chain takes it
 * up again, just before the handler. Only the door sets this header; a visitor's
 * headers never reach Amicable.
 */
export const CALL_HEADER = "x-essex-call";
export const pendingCalls = new Map<string, CallContext>();

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Amicable's mail goes through ours, with the same limits on who can be flooded. */
function mailerFor(mailer: Mailer | null): AmicableMailer {
  // The development mailer only prints to the terminal, so Amicable says email isn't connected.
  if (!mailer || mailer.provider === "console") return new AmicableMailer(null, null);
  return new AmicableMailer("Essex Local", async (mail) => {
    const context = callContext.getStore();
    if (!context || !(await context.maySend())) throw new Error("The limit on emails has been reached for now.");
    await mailer.send({
      to: mail.to,
      subject: mail.subject.slice(0, 200),
      text: mail.text,
      html: `<p style="white-space:pre-wrap">${escapeHtml(mail.text)}</p>`,
      replyTo: mail.replyTo ?? context.replyTo ?? undefined,
      private: true,
    });
    return {};
  });
}

/** `dataDir` holds what's saved; `cacheDir` (the same folder unless given) holds the working copy. */
export async function createEngine(deps: { dataDir: string; cacheDir?: string | undefined; mailer: Mailer | null; appUrl: string }) {
  const dir = path.join(deps.cacheDir ?? deps.dataDir, "amicable");
  const uploadsDir = path.join(dir, "uploads");
  await mkdir(uploadsDir, { recursive: true });
  const db = openDb(path.join(dir, "cache.db"));
  const services = new Services({ db, ai: new AI({ db }), uploadsDir, mailer: mailerFor(deps.mailer) });
  services.takeNote = async (words) => (await callContext.getStore()?.takeNote?.(words)) ?? { ok: false, error: "Notes can only be taken by the signed-in owner." };
  const { app } = await buildApp({
    services,
    external: true,
    staticDir: null,
    secureCookies: true,
    google: null,
    trustProxy: false,
    appUrl: deps.appUrl,
  });
  // Callback style, so the handler runs in the same chain and sees the context.
  app.addHook("preHandler", (req, _reply, done) => {
    const id = req.headers[CALL_HEADER];
    const context = typeof id === "string" ? pendingCalls.get(id) : undefined;
    if (context) callContext.enterWith(context);
    done();
  });
  await app.ready();
  const persistence = createPersistence({
    db,
    analyticsDir: path.join(deps.dataDir, "analytics"),
    uploadsDir,
    onReplaced: (id) => services.forgetBusiness(id),
  });
  return { app, db, services, persistence };
}

export type Engine = Awaited<ReturnType<typeof createEngine>>;
