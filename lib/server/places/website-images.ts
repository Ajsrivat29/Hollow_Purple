import "server-only";

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { after } from "next/server";
import { attrOf, bodyOf, parseHtml, queryAll, removeElements, textOf } from "@/lib/server/places/html-dom";

import { geminiKeyList } from "@/lib/server/ai/gemini";
import { singleton } from "@/lib/server/cache";
import { reviewImages, type ImageCandidate } from "@/lib/server/places/image-review";
import type { OsmPlace } from "@/lib/server/places/osm-normalize";
import { httpsUrl, readWebsite, websiteHost } from "@/lib/server/places/public-website";
import { identityText, provesLocation } from "@/lib/server/places/website-identity";
import type { PlacePhoto, PlaceSummary } from "@/lib/types";

const cacheFile = path.join(process.cwd(), "data", "cache", "website-images.json");
const interval = 5 * 60_000;
const retryAfter = 7 * 24 * 60 * 60_000;
const reviewWindow = 24 * 60 * 60_000;
const reviewLimit = 12;
const socialHosts = /(^|\.)(facebook\.com|instagram\.com|yelp\.com|doordash\.com|ubereats\.com|google\.com|linktr\.ee)$/i;
const genericImage = /placeholder|favicon|default[-_]?image|qr[-_]?code|grubhub[-_]?logo|powered[-_]?by/i;

interface Entry {
  name: string;
  website: string;
  checked: number;
  reviewed?: boolean;
  photo?: string;
  logo?: string;
  source?: string;
}

const state = singleton("official-website-images", () => ({
  entries: new Map<string, Entry>(),
  loaded: null as Promise<void> | null,
  nextRun: 0,
  running: false,
}));

export function loadWebsiteImages(): Promise<void> {
  return state.loaded ??= readFile(cacheFile, "utf8").then((json) => {
    const entries = JSON.parse(json) as Record<string, Entry>;
    for (const [id, entry] of Object.entries(entries)) state.entries.set(id, entry);
  }).catch(() => {});
}

function sameBusiness(entry: Entry | undefined, place: Pick<PlaceSummary, "name" | "website">): entry is Entry {
  return !!entry && entry.name === place.name && entry.website === place.website;
}

export function applyWebsiteImages<T extends PlaceSummary>(place: T): T {
  const entry = state.entries.get(place.id);
  if (place.isChain || !sameBusiness(entry, place) || !entry.source) return place;
  if (process.env.REVIEW_BUSINESS_IMAGES === "true" && !entry.reviewed) return place;
  const image = (url: string): PlacePhoto => ({
    name: url,
    imageUrl: url,
    attributions: [{ displayName: "Business website", uri: entry.source }],
  });
  const photo = place.photo ?? (entry.photo ? image(entry.photo) : null);
  const logo = place.logo ?? (entry.logo ? image(entry.logo) : undefined);
  return { ...place, photo, logo };
}

function attributes(tag: string): Record<string, string> {
  return Object.fromEntries(Array.from(
    tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g),
    ([, name, double, single]) => [name?.toLowerCase(), (double ?? single ?? "").replace(/&amp;/gi, "&")],
  ));
}

function metadata(html: string, place: OsmPlace): { photos: string[]; logo?: string } {
  const name = identityText(place.name);
  const pageNames = [html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ?? ""];
  const photos = [];
  for (const tag of html.matchAll(/<meta\b[^>]{0,4000}>/gi)) {
    const attr = attributes(tag[0]);
    const property = attr.property ?? attr.name;
    if (!attr.content) continue;
    if (property === "og:title" || property === "og:site_name") pageNames.push(attr.content);
    if (property === "og:image" || property === "og:image:secure_url" || property === "twitter:image") photos.push(attr.content);
  }
  if (name.length < 5 || !pageNames.some((title) => identityText(title).includes(name))) return { photos: [] };

  const images = Array.from(html.matchAll(/<img\b[^>]{0,4000}>/gi), (tag) => attributes(tag[0]));
  const logo = images.find((attr) => attr.src && /\blogo\b/i.test(`${attr.alt ?? ""} ${attr.src}`) && identityText(attr.alt ?? "").includes(name));
  for (const { alt, src } of images) {
    if (src && alt && /\b(?:storefront|exterior|interior|shopfront)\b/i.test(alt)) photos.push(src);
  }
  return { photos: [...new Set(photos)].filter((photo) => photo !== logo?.src).slice(0, 3), logo: logo?.src };
}

async function usableImage(value: string | undefined, base: URL, review: boolean): Promise<Awaited<ReturnType<typeof readWebsite>> | undefined> {
  if (!value) return;
  try {
    const url = httpsUrl(new URL(value, base).href);
    if (genericImage.test(url.pathname) || socialHosts.test(url.hostname)) return;
    const image = await readWebsite(url, review ? "IMAGE" : "HEAD");
    if (/^image\/(avif|gif|jpeg|png|svg\+xml|webp)$/i.test(image.type)) return image;
  } catch {
    // Leave the listing unchanged when the original host cannot serve an image.
  }
}

async function checkWebsite(place: OsmPlace, website: string, review: boolean): Promise<Entry> {
  const entry: Entry = { name: place.name, website, checked: Date.now(), reviewed: review };
  try {
    const url = httpsUrl(website.replace(/^http:/i, "https:"));
    if (socialHosts.test(websiteHost(url))) return entry;
    const page = await readWebsite(url, "GET");
    if (page.type !== "text/html") return entry;
    const { photos, logo } = metadata(page.body, place);
    if (review) {
      const doc = parseHtml(page.body);
      removeElements(doc, "script, style, template, [hidden]");
      const telHrefs = queryAll(doc, 'a[href^="tel:"]').map((el) => attrOf(el, "href") ?? "").join(" ");
      if (!provesLocation(`${textOf(bodyOf(doc))} ${telHrefs}`, place)) return entry;
    }
    const candidates = [...photos.map((value) => ({ kind: "photo" as const, value })), { kind: "logo" as const, value: logo }];
    const fetched = await Promise.all(candidates.map(async ({ kind, value }) => ({
      kind, asset: await usableImage(value, page.url, review),
    })));
    if (review) {
      const visual: ImageCandidate[] = fetched.flatMap(({ kind, asset }) => asset?.image?.length
        ? [{ kind, url: asset.url.href, type: asset.type, image: asset.image }] : []);
      Object.assign(entry, await reviewImages({ name: place.name, address: place.fullAddress, source: page.url.origin }, visual));
    } else {
      entry.logo = fetched.find(({ kind, asset }) => kind === "logo" && asset)?.asset?.url.href;
      entry.photo = fetched.find(({ kind, asset }) => kind === "photo" && asset)?.asset?.url.href;
    }
    entry.source = page.url.href;
  } catch {
    // Retry on a later pass without interrupting directory searches.
  }
  return entry;
}

export function queueWebsiteImages(places: readonly OsmPlace[]): void {
  if (state.running || Date.now() < state.nextRun || process.env.AUTO_BUSINESS_IMAGES === "false") return;
  state.running = true;
  state.nextRun = Date.now() + interval;
  after(async () => {
    try {
      await loadWebsiteImages();
      const review = process.env.REVIEW_BUSINESS_IMAGES === "true";
      if (review && !geminiKeyList().length) return;
      const now = Date.now();
      if (review && [...state.entries.values()].filter((entry) => entry.reviewed && now - entry.checked < reviewWindow).length >= reviewLimit) return;
      const batch = places.filter((place) => {
        if (place.isChain || !place.website) return false;
        const previous = state.entries.get(place.id);
        return !sameBusiness(previous, place) || (review && !previous.reviewed) || now - previous.checked >= retryAfter;
      }).slice(0, review ? 1 : 4);
      if (!batch.length) return;
      for (const place of batch) {
        if (!place.website) continue;
        const entry = await checkWebsite(place, place.website, review);
        const previous = state.entries.get(place.id);
        if (sameBusiness(previous, place) && (!review || previous.reviewed)) {
          entry.photo ??= previous.photo;
          entry.logo ??= previous.logo;
          entry.source ??= previous.source;
        }
        state.entries.set(place.id, entry);
      }
      await mkdir(path.dirname(cacheFile), { recursive: true });
      const temporary = `${cacheFile}.${process.pid}.tmp`;
      await writeFile(temporary, JSON.stringify(Object.fromEntries(state.entries)));
      await rename(temporary, cacheFile);
    } catch {
      console.warn("[places] Website image cache could not be refreshed");
    } finally {
      state.running = false;
    }
  });
}
