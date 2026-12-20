/**
 * Tidying what strangers and owners type or paste. Words are kept as written;
 * only control and direction-override characters and runaway spacing go.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { z } from "zod";

const HIDDEN = /[\u0000-\u0008\u000B-\u001F\u007F​-‏‪-‮⁦-⁩﻿]/g;

/** A message or reply: paragraphs kept. */
export function cleanBody(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(HIDDEN, "")
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** One line, such as a name or subject. Null if nothing is left. */
export function cleanLine(raw: string, max: number): string | null {
  return cleanBody(raw).replace(/\s+/g, " ").slice(0, max).trim() || null;
}

const email = z.email().max(120);
export const asEmail = (raw: string): string | null => (email.safeParse(raw.trim()).success ? raw.trim().toLowerCase() : null);

export function asPhone(raw: string): string | null {
  const value = raw.trim();
  const digits = value.replace(/\D/g, "").length;
  return /^\+?[\d\s().-]{7,30}$/.test(value) && digits >= 7 && digits <= 15 ? value : null;
}
