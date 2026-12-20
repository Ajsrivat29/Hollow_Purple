/**
 * Upload checks for owner photos. The browser's claimed type is never trusted:
 * the file's own first bytes decide what it is. Only JPEG, PNG and WebP pass.
 * SVG (can carry scripts), GIF, HTML and everything else are refused.
 */
import { HttpError } from "./http.ts";
import type { AssetExtension } from "./store.ts";

export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
/** Photos kept per business, including the logo. */
export const MAX_ASSETS_PER_BUSINESS = 12;

const MIME: Record<AssetExtension, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };
export const mimeForExtension = (ext: string): string | undefined => MIME[ext as AssetExtension];

export function detectImageType(bytes: Uint8Array): AssetExtension | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (
    bytes.length >= 8 &&
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)
  ) {
    return "png";
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  ) {
    return "webp";
  }
  return null;
}

/** Throws a clear HttpError unless the file is an allowed image within the size limit. */
export function validateImage(bytes: Uint8Array, claimedType: string | undefined): AssetExtension {
  if (bytes.length === 0) throw new HttpError(422, "VALIDATION_FAILED", "That file is empty.");
  if (bytes.length > MAX_UPLOAD_BYTES) {
    throw new HttpError(413, "PAYLOAD_TOO_LARGE", `Photos can be up to ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`);
  }
  const ext = detectImageType(bytes);
  if (!ext) throw new HttpError(415, "UNSUPPORTED_MEDIA", "Please upload a JPEG, PNG or WebP photo.");
  // A mismatch between what the browser says and what the bytes are is suspicious.
  if (claimedType && claimedType !== MIME[ext] && !(ext === "jpg" && claimedType === "image/jpg")) {
    throw new HttpError(415, "UNSUPPORTED_MEDIA", "That file's type doesn't match its contents.");
  }
  return ext;
}
