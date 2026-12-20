/**
 * One-time codes that prove an owner controls an email address (or phone).
 *
 * - 6 digits, valid for 10 minutes, 5 wrong guesses and the code is dead.
 * - Codes are kept only as HMACs, in memory and (so a restart doesn't end
 *   pending codes or hand out fresh guesses) in a small state file.
 * - Contacts are stored hashed, never raw.
 * - Email goes out through the configured mailer (SMTP such as Gmail, or
 *   Resend). In development with neither, the code is printed to the server
 *   console instead.
 * - Texting a phone needs a paid SMS service, so phone verification is not
 *   available in production. In development it uses the console like email.
 */
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

import { codeEmail } from "../mail/code-email.ts";
import type { Mailer } from "../mail/mailer.ts";
import { HttpError } from "./http.ts";
import { stateFile } from "./persist.ts";

export type Channel = "email" | "phone";

export const OTP_TTL_SECONDS = 10 * 60;
export const MAX_ATTEMPTS = 5;

export interface NormalizedContact {
  channel: Channel;
  /** Lowercased email, or 10 US digits. */
  value: string;
  masked: string;
}

/** Decides whether a string is an email or a US phone number, or throws a 422. */
export function normalizeContact(raw: string): NormalizedContact {
  const text = raw.trim();
  if (text.includes("@")) {
    const email = text.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 120) {
      throw new HttpError(422, "VALIDATION_FAILED", "Enter a valid email address or US phone number.");
    }
    const [name, domain] = email.split("@");
    return { channel: "email", value: email, masked: `${name[0]}${"*".repeat(Math.min(Math.max(name.length - 1, 2), 6))}@${domain}` };
  }
  const digits = text.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  if (digits.length !== 10) throw new HttpError(422, "VALIDATION_FAILED", "Enter a valid email address or US phone number.");
  return { channel: "phone", value: digits, masked: `(***) ***-${digits.slice(6)}` };
}

export interface OtpSender {
  /** Delivers the code. Throws if it could not be sent. */
  send(contact: NormalizedContact, code: string): Promise<void>;
}

/** Prints the code to the server console. Development only. */
export function consoleSender(log: (line: string) => void = console.log): OtpSender {
  return {
    async send(contact, code) {
      log(`[otp] verification code for ${contact.masked}: ${code}`);
    },
  };
}

const PHONE_UNAVAILABLE = "Phone verification isn't available yet. Please use an email address.";

/** Emails the code through whichever provider is configured. */
export function mailSender(mailer: Mailer): OtpSender {
  return {
    async send(contact, code) {
      if (contact.channel !== "email") throw new HttpError(422, "VALIDATION_FAILED", PHONE_UNAVAILABLE);
      try {
        await mailer.send(codeEmail(contact.value, code, OTP_TTL_SECONDS / 60, "verification"));
      } catch {
        throw new HttpError(502, "UPSTREAM_ERROR", "We couldn't send the code. Please try again in a minute.");
      }
    },
  };
}

export type CodeCheck =
  | { status: "ok" }
  | { status: "wrong"; attemptsLeft: number }
  | { status: "locked"; justNow: boolean }
  | { status: "expired" };

interface Pending {
  codeHmac: string;
  expiresAt: number;
  attempts: number;
}

export function createOtpService(opts: {
  secret: string;
  sender: OtpSender | null;
  now?: () => number;
  /** Test hook: pick the code. */
  generate?: () => string;
  /** Where pending codes are kept across restarts. */
  file?: string;
}) {
  const now = opts.now ?? Date.now;
  const saved = opts.file ? stateFile<[string, Pending][]>(opts.file) : null;
  const pending = new Map<string, Pending>((saved?.read() ?? []).filter(([, p]) => p.expiresAt >= now()));
  const save = () => saved?.write([...pending]);

  const hmac = (text: string) => createHmac("sha256", opts.secret).update(text).digest("hex");
  /** A stable fingerprint of the contact, safe to store. */
  const contactHash = (contact: NormalizedContact) => hmac(`contact:${contact.channel}:${contact.value}`);
  const keyFor = (businessId: string, contact: NormalizedContact) => `${businessId}|${contactHash(contact)}`;

  const makeCode = () => (opts.generate ?? (() => String(randomInt(0, 1_000_000)).padStart(6, "0")))();

  /** Stores only an HMAC of the code. Any earlier code for the same key stops working. */
  function remember(scope: string, contact: NormalizedContact, code: string) {
    pending.set(keyFor(scope, contact), {
      codeHmac: hmac(`code:${scope}:${contactHash(contact)}:${code}`),
      expiresAt: now() + OTP_TTL_SECONDS * 1000,
      attempts: 0,
    });
    if (pending.size > 5000) for (const [k, p] of pending) if (p.expiresAt < now()) pending.delete(k);
    save();
  }

  /**
   * Checks a guess against the pending code. A right guess uses the code up.
   * The MAX_ATTEMPTS-th wrong guess locks it until a new one is issued.
   */
  function check(scope: string, contact: NormalizedContact, code: string): CodeCheck {
    const key = keyFor(scope, contact);
    const entry = pending.get(key);
    if (!entry || entry.expiresAt < now()) {
      if (pending.delete(key)) save();
      return { status: "expired" };
    }
    if (entry.attempts >= MAX_ATTEMPTS) return { status: "locked", justNow: false };
    const given = Buffer.from(hmac(`code:${scope}:${contactHash(contact)}:${code}`));
    const wanted = Buffer.from(entry.codeHmac);
    if (given.length === wanted.length && timingSafeEqual(given, wanted)) {
      pending.delete(key); // one use only
      save();
      return { status: "ok" };
    }
    entry.attempts++;
    save();
    if (entry.attempts >= MAX_ATTEMPTS) return { status: "locked", justNow: true };
    return { status: "wrong", attemptsLeft: MAX_ATTEMPTS - entry.attempts };
  }

  return {
    contactHash,

    /** Sends a fresh code. Returns it too, so a test or dev-echo setup can read it. */
    async request(businessId: string, contact: NormalizedContact): Promise<{ code: string; expiresInSeconds: number }> {
      if (!opts.sender) {
        throw new HttpError(503, "UPSTREAM_ERROR", "Owner verification isn't set up yet. Please try again later.");
      }
      const code = makeCode();
      await opts.sender.send(contact, code);
      remember(businessId, contact, code);
      return { code, expiresInSeconds: OTP_TTL_SECONDS };
    },

    /** Makes and remembers a fresh code without sending it. The caller decides whether it is delivered. */
    issue(scope: string, contact: NormalizedContact): { code: string; expiresInSeconds: number } {
      const code = makeCode();
      remember(scope, contact, code);
      return { code, expiresInSeconds: OTP_TTL_SECONDS };
    },

    check,

    /** True if the code is right. A wrong guess counts; too many kills the code. */
    confirm(businessId: string, contact: NormalizedContact, code: string): boolean {
      return check(businessId, contact, code).status === "ok";
    },
  };
}

export type OtpService = ReturnType<typeof createOtpService>;
