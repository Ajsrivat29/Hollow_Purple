/**
 * Account sessions are kept on the server, so signing out really ends them.
 *
 * The browser holds a random 256-bit token in an httpOnly cookie. The server
 * keeps one small file per session, named by an HMAC of the token (the folder
 * alone cannot be replayed as cookies), with the owner's email encrypted.
 *
 *   <dir>/<hmac(token)>.json
 */
import { createHmac, randomBytes } from "node:crypto";
import path from "node:path";

import { z } from "zod";

import { readFile, readFolder, rm, writeAtomic } from "../storage/files.ts";
import { createSealer } from "./seal.ts";

export const ACCOUNT_COOKIE = "el_account";
export const ACCOUNT_SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const PRUNE_EVERY_MS = 60 * 60 * 1000;

const fileSchema = z.object({
  v: z.literal(1),
  contactHash: z.string().length(64),
  sealedEmail: z.string(),
  expiresAt: z.number(),
  /** Which of the owner's own businesses this session is working on. Set only by the server. */
  active: z.string().max(128).optional(),
  sealedName: z.string().optional(),
  method: z.enum(["code", "google", "google_unconfirmed"]).default("code"),
  /** Whether this session has had a business: if it loses the last one, it is ended. */
  owner: z.boolean().default(true),
});

/** "google_unconfirmed" is a Google sign-in whose mailbox Google doesn't run: a user until a code confirms it. */
export type SignInMethod = z.infer<typeof fileSchema>["method"];

export interface AccountSession {
  /** The key businesses are matched against. For an unconfirmed Google sign-in it matches none. */
  contactHash: string;
  email: string;
  name: string | null;
  method: SignInMethod;
  owner: boolean;
  /** When the owner signed in, in milliseconds since the epoch. */
  createdAt: number;
  /** Milliseconds since the epoch. */
  expiresAt: number;
  /** The business the owner chose, if they have chosen one. */
  active?: string;
}

export interface NewSession {
  contactHash: string;
  email: string;
  name?: string | null;
  method?: SignInMethod;
  owner?: boolean;
  active?: string | undefined;
}

export function createAccountSessions(opts: { dir: string; secret: string; now?: () => number }) {
  const now = opts.now ?? Date.now;
  const mac = (text: string) => createHmac("sha256", opts.secret).update(text);
  const { seal, unseal } = createSealer(opts.secret, "account-session:email-key");
  const fileFor = (token: string) => path.join(opts.dir, `${mac(`account-session:${token}`).digest("hex")}.json`);
  let prunedAt = 0;

  function parse(text: string) {
    try {
      return fileSchema.parse(JSON.parse(text));
    } catch {
      return null; // damaged: not signed in
    }
  }

  /** Null when missing or damaged. A store that can't be reached is an error: it must not sign anyone out. */
  async function read(file: string) {
    try {
      return parse(await readFile(file, "utf8"));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }

  /** Deletes expired session files, at most once an hour. */
  async function prune() {
    if (now() - prunedAt < PRUNE_EVERY_MS) return;
    prunedAt = now();
    for (const file of await readFolder(opts.dir)) {
      const entry = parse(file.text);
      if (!entry || entry.expiresAt <= now()) await rm(path.join(opts.dir, file.name), { force: true });
    }
  }

  return {
    /** Starts a session and returns the token for the cookie. Always a new token. */
    async create(identity: NewSession): Promise<string> {
      // Tidying is a courtesy: it never stands between someone and their sign-in.
      await prune().catch((err) => console.warn(`[auth] event=prune_failed error=${(err as Error).name}`));
      const token = randomBytes(32).toString("base64url");
      const entry = {
        v: 1,
        contactHash: identity.contactHash,
        sealedEmail: seal(identity.email),
        expiresAt: now() + ACCOUNT_SESSION_TTL_SECONDS * 1000,
        method: identity.method ?? "code",
        owner: identity.owner ?? true,
        ...(identity.name ? { sealedName: seal(identity.name) } : {}),
        ...(identity.active ? { active: identity.active } : {}),
      };
      await writeAtomic(fileFor(token), JSON.stringify(entry));
      return token;
    },

    async get(token: string | undefined | null): Promise<AccountSession | null> {
      if (!token || !TOKEN.test(token)) return null;
      const entry = await read(fileFor(token));
      if (!entry) return null;
      const email = unseal(entry.sealedEmail);
      if (entry.expiresAt <= now() || email === null) {
        await rm(fileFor(token), { force: true });
        return null;
      }
      return {
        contactHash: entry.contactHash,
        email,
        name: entry.sealedName ? unseal(entry.sealedName) : null,
        method: entry.method,
        owner: entry.owner,
        createdAt: entry.expiresAt - ACCOUNT_SESSION_TTL_SECONDS * 1000,
        expiresAt: entry.expiresAt,
        ...(entry.active ? { active: entry.active } : {}),
      };
    },

    /** Notes that this session now has a business. */
    async markOwner(token: string | undefined | null): Promise<void> {
      if (!token || !TOKEN.test(token)) return;
      const entry = await read(fileFor(token));
      if (entry) await writeAtomic(fileFor(token), JSON.stringify({ ...entry, owner: true }));
    },

    /** Remembers which business the owner is working on. The caller must have checked that this session owns it. */
    async setActive(token: string | undefined | null, businessId: string): Promise<void> {
      if (!token || !TOKEN.test(token)) return;
      const entry = await read(fileFor(token));
      if (entry) await writeAtomic(fileFor(token), JSON.stringify({ ...entry, active: businessId }));
    },

    async destroy(token: string | undefined | null): Promise<void> {
      if (!token || !TOKEN.test(token)) return;
      await rm(fileFor(token), { force: true });
    },

    /** Signs one email out of every browser. */
    async destroyAll(contactHash: string): Promise<void> {
      for (const file of await readFolder(opts.dir)) {
        if (parse(file.text)?.contactHash === contactHash) await rm(path.join(opts.dir, file.name), { force: true });
      }
    },
  };
}

export type AccountSessions = ReturnType<typeof createAccountSessions>;

function cookie(name: string, value: string, maxAge: number, production: boolean): string {
  const attrs = [`${name}=${value}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAge}`];
  if (production) attrs.push("Secure");
  return attrs.join("; ");
}

export const accountCookie = (token: string, production: boolean) => cookie(ACCOUNT_COOKIE, token, ACCOUNT_SESSION_TTL_SECONDS, production);

/** A Set-Cookie value that removes the named cookie from the browser. */
export const expiredCookie = (name: string, production: boolean) => cookie(name, "", 0, production);
