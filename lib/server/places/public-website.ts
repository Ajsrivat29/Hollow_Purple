import "server-only";

import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";

const nonPublic = new BlockList();
export const WEBSITE_CRAWLER = "EssexLocal";

export class WebsiteStatusError extends Error {
  constructor(readonly status: number) {
    super(`Website returned ${status}`);
  }
}
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) nonPublic.addSubnet(address, prefix);

export const websiteHost = (url: URL) => url.hostname.replace(/^www\./, "");

export function httpsUrl(value: string): URL {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
    !url.hostname.includes(".") || isIP(url.hostname)) throw new Error("Unsupported website URL");
  return url;
}

/** Resolve each hop and pin the connection to a public IPv4 address. */
export async function readWebsite(
  url: URL, method: "GET" | "HEAD" | "IMAGE", beforeRequest?: (url: URL) => Promise<void>, redirects = 0,
): Promise<{
  url: URL;
  type: string;
  body: string;
  image?: Buffer;
}> {
  httpsUrl(url.href);
  await beforeRequest?.(url);
  const { address } = await lookup(url.hostname, { family: 4 });
  if (nonPublic.check(address)) throw new Error("Nonpublic address");

  const response = await new Promise<{ type: string; body: string; image?: Buffer; redirect?: string }>((resolve, reject) => {
    const req = request(url, {
      method: method === "IMAGE" ? "GET" : method,
      family: 4,
      lookup: (_hostname, _options, callback) => callback(null, address, 4),
      agent: false,
      signal: AbortSignal.timeout(6_000),
      headers: { "User-Agent": `${WEBSITE_CRAWLER}/1.0 (Essex County business directory)` },
    }, (res) => {
      res.on("error", reject);
      const status = res.statusCode ?? 0;
      const type = (res.headers["content-type"] ?? "").split(";")[0] ?? "";
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
        resolve({ type, body: "", redirect: res.headers.location });
        res.destroy();
        return;
      }
      if (status !== 200) {
        reject(new WebsiteStatusError(status));
        res.destroy();
        return;
      }
      const readable = method === "IMAGE" ? /^image\/(jpeg|png|webp)$/.test(type) : type === "text/html" || type === "text/plain";
      if (method === "HEAD" || !readable) {
        resolve({ type, body: "" });
        res.destroy();
        return;
      }
      const chunks: Buffer[] = [];
      let length = 0;
      const limit = method === "IMAGE" ? 1_500_000 : 256_000;
      res.on("data", (chunk: Buffer) => {
        chunks.push(chunk.subarray(0, limit - length));
        length += chunk.length;
        if (length >= limit) {
          if (method === "IMAGE") reject(new Error("Image exceeds review size limit"));
          else resolve({ type, body: Buffer.concat(chunks).toString("utf8") });
          res.destroy();
        }
      });
      res.on("end", () => {
        const bytes = Buffer.concat(chunks);
        resolve(method === "IMAGE" ? { type, body: "", image: bytes } : { type, body: bytes.toString("utf8") });
      });
    });
    req.on("error", reject);
    req.end();
  });
  if (!response.redirect) return { url, type: response.type, body: response.body, image: response.image };
  const next = httpsUrl(new URL(response.redirect, url).href);
  if (redirects >= 2 || websiteHost(next) !== websiteHost(url)) throw new Error("Unsupported redirect");
  return readWebsite(next, method, beforeRequest, redirects + 1);
}
