/** Encrypts small private values (an email, a name) before they are written to disk. */
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

export function createSealer(secret: string, purpose: string) {
  const key = createHmac("sha256", secret).update(purpose).digest();
  return {
    seal(text: string): string {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
    },
    /** Null when the value was altered or sealed under another secret. */
    unseal(sealed: string): string | null {
      try {
        const raw = Buffer.from(sealed, "base64url");
        const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12), { authTagLength: 16 });
        decipher.setAuthTag(raw.subarray(12, 28));
        return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
      } catch {
        return null;
      }
    },
  };
}
