/**
 * Accounts: one per verified email, however the person signs in. Google
 * accounts are found by Google's permanent id (`sub`) first, so a changed Gmail
 * address stays the same account.
 *
 * An account says who someone is and nothing about what they may do. Whether
 * they are an owner is asked of the business records on every request.
 *
 *   <dir>/<hmac(email)>.json     the id of Google and the name are not stored readable
 */
import { createHmac, randomBytes } from "node:crypto";
import path from "node:path";

import { z } from "zod";

import { readFile, readFolder, rm, writeAtomic } from "../storage/files.ts";
import { createSealer } from "./seal.ts";

const fileSchema = z.object({
  v: z.literal(1),
  id: z.string().min(1),
  emailHash: z.string().regex(/^[a-f0-9]{64}$/),
  subHash: z.string().nullable(),
  sealedName: z.string().nullable(),
  createdAt: z.string(),
  lastSignInAt: z.string(),
});
type Stored = z.infer<typeof fileSchema>;

export interface UserAccount {
  id: string;
  name: string | null;
  /** True once a Google account has signed in to it. */
  google: boolean;
}

export type GoogleLink =
  | { ok: true; account: UserAccount; /** The email now belongs to a different Google account: older sessions must end. */ replaced: boolean }
  | { ok: false };

export function createUsers(opts: { dir: string; secret: string; now?: () => number }) {
  const now = opts.now ?? Date.now;
  const sealer = createSealer(opts.secret, "user:name-key");
  const subHashOf = (sub: string) => createHmac("sha256", opts.secret).update(`google-sub:${sub}`).digest("hex");
  const fileFor = (emailHash: string) => {
    if (!/^[a-f0-9]{64}$/.test(emailHash)) throw new Error("not an email fingerprint");
    return path.join(opts.dir, `${emailHash}.json`);
  };
  let queue: Promise<unknown> = Promise.resolve();
  /** One change at a time, so two first sign-ins can't make two accounts. */
  function inTurn<T>(fn: () => Promise<T>): Promise<T> {
    const next = queue.then(fn, fn);
    queue = next.catch(() => undefined);
    return next;
  }

  function parse(text: string): Stored | null {
    try {
      return fileSchema.parse(JSON.parse(text));
    } catch {
      return null;
    }
  }

  /** Null for an account that isn't there or is damaged. A store that can't be reached is an error, never "no account". */
  async function read(file: string): Promise<Stored | null> {
    try {
      return parse(await readFile(file, "utf8"));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }

  async function bySub(subHash: string): Promise<Stored | null> {
    for (const file of await readFolder(opts.dir)) {
      const entry = parse(file.text);
      if (entry?.subHash === subHash) return entry;
    }
    return null;
  }

  const view = (s: Stored): UserAccount => ({ id: s.id, name: s.sealedName ? sealer.unseal(s.sealedName) : null, google: s.subHash !== null });

  async function write(entry: Stored): Promise<UserAccount> {
    const stamped = { ...entry, lastSignInAt: new Date(now()).toISOString() };
    await writeAtomic(fileFor(entry.emailHash), JSON.stringify(stamped));
    return view(stamped);
  }

  const fresh = (emailHash: string): Stored => {
    const at = new Date(now()).toISOString();
    return { v: 1, id: randomBytes(16).toString("hex"), emailHash, subHash: null, sealedName: null, createdAt: at, lastSignInAt: at };
  };

  return {
    async byEmail(emailHash: string): Promise<UserAccount | null> {
      const entry = await read(fileFor(emailHash));
      return entry ? view(entry) : null;
    },

    /** Someone proved this inbox with a code: their account, made if need be. */
    signInByCode(emailHash: string): Promise<UserAccount> {
      return inTurn(async () => write((await read(fileFor(emailHash))) ?? fresh(emailHash)));
    },

    signInByGoogle(input: { sub: string; emailHash: string; name: string | null; authoritative: boolean }): Promise<GoogleLink> {
      return inTurn(async () => {
        const subHash = subHashOf(input.sub);
        const mine = await bySub(subHash);
        const atEmail = await read(fileFor(input.emailHash));
        const named = (entry: Stored): Stored => ({ ...entry, subHash, sealedName: input.name ? sealer.seal(input.name) : entry.sealedName });

        if (mine && mine.emailHash === input.emailHash) return { ok: true, account: await write(named(mine)), replaced: false };
        if (atEmail && atEmail.subHash && atEmail.subHash !== subHash) {
          // Only a mailbox Google runs itself can show the address has really changed hands.
          if (!input.authoritative) return { ok: false };
        }
        const replaced = Boolean(atEmail?.subHash && atEmail.subHash !== subHash);
        // The Google account's email changed: its account follows it, unless the new address already has one.
        const base = atEmail ?? (mine ? { ...mine, emailHash: input.emailHash } : fresh(input.emailHash));
        const account = await write(named(base));
        if (mine) {
          if (atEmail) await write({ ...mine, subHash: null });
          else await rm(fileFor(mine.emailHash), { force: true });
        }
        return { ok: true, account, replaced };
      });
    },
  };
}

export type Users = ReturnType<typeof createUsers>;
