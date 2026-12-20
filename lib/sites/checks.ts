/**
 * Deterministic checks on a finished page. Plain code, no AI.
 *
 * 1. Facts match: every name, phone, address, hour and price on the page is
 *    exactly the owner's, and nothing that looks like a fact (phone, email,
 *    price, time, street address, year, number) appears that the owner did not give.
 * 2. Claims: awards, reviews, superlatives, credentials, ownership and
 *    experience claims are caught unless the owner wrote the same words.
 * 3. HTML: valid structure, accessibility basics, WCAG AA colour contrast.
 * 4. Links: anchors resolve, only safe schemes and known hosts.
 * 5. Blocking: no <script>, no inline event handlers, no iframes or forms, no
 *    javascript:/data: URLs, no external CSS.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { Parser } from "htmlparser2";

import { AA_TEXT, contrastRatio, HERO_TINT, mixColors } from "./color.ts";
import { displayAddress, displayPhone, factsText, orderedHours, phoneDigits, telHref } from "./format.ts";
import type { CheckIssue, IntakeFacts, SiteCopy } from "./schemas.ts";

export const ASSET_PATH_PREFIX = "/b/assets/";

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
/** Tags that must never appear. */
const BANNED_TAGS = new Set([
  "script", "noscript", "iframe", "frame", "frameset", "object", "embed", "applet", "form", "input", "textarea",
  "select", "button", "link", "base", "template", "svg", "math", "audio", "video", "source", "canvas", "dialog",
]);

interface El {
  name: string;
  attrs: Record<string, string>;
  text: string;
  ctx: string;
}

interface Parsed {
  doctype: boolean;
  elements: El[];
  impliedCloses: string[];
  styleText: string;
  title: string;
  bodyText: string;
  ctxText: Record<string, string>;
}

function parseHtml(html: string): Parsed {
  const out: Parsed = { doctype: false, elements: [], impliedCloses: [], styleText: "", title: "", bodyText: "", ctxText: {} };
  const stack: { el: El; pushedCtx: boolean }[] = [];
  const ctxStack: string[] = ["document"];
  let inStyle = false;
  let inTitle = false;
  let inScript = false;

  const parser = new Parser(
    {
      onprocessinginstruction(name, data) {
        if (name.toLowerCase() === "!doctype" && /^!doctype\s+html\s*$/i.test(data.trim())) out.doctype = true;
      },
      onopentag(name, attrs) {
        const el: El = { name, attrs, text: "", ctx: ctxStack[ctxStack.length - 1] };
        out.elements.push(el);
        let pushedCtx = false;
        if (name === "style") inStyle = true;
        if (name === "title") inTitle = true;
        if (name === "script") inScript = true;
        if (name === "section" && attrs.id) {
          ctxStack.push(attrs.id);
          pushedCtx = true;
        } else if (name === "header" || name === "footer") {
          ctxStack.push(name);
          pushedCtx = true;
        }
        if (!VOID.has(name)) stack.push({ el, pushedCtx });
        // A space at every tag boundary keeps neighbouring cells from running together.
        const ctx = ctxStack[ctxStack.length - 1];
        out.ctxText[ctx] = (out.ctxText[ctx] ?? "") + " ";
        for (const s of stack) s.el.text += " ";
      },
      ontext(data) {
        if (inStyle) return void (out.styleText += data);
        if (inTitle) return void (out.title += data);
        if (inScript) return;
        const ctx = ctxStack[ctxStack.length - 1];
        out.ctxText[ctx] = (out.ctxText[ctx] ?? "") + data;
        out.bodyText += data;
        for (const s of stack) s.el.text += data;
      },
      onclosetag(name, isImplied) {
        if (name === "style") inStyle = false;
        if (name === "title") inTitle = false;
        if (name === "script") inScript = false;
        if (VOID.has(name)) return;
        if (isImplied) out.impliedCloses.push(name);
        const top = stack.pop();
        if (top?.pushedCtx) ctxStack.pop();
        const ctx = ctxStack[ctxStack.length - 1];
        out.ctxText[ctx] = (out.ctxText[ctx] ?? "") + " ";
        out.bodyText += " ";
      },
    },
    { decodeEntities: true, recognizeSelfClosing: false },
  );
  parser.write(html);
  parser.end();
  return out;
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim();
const lower = (s: string) => norm(s).toLowerCase();

/* ───────────────────────────── claim lexicon ─────────────────────────── */

const CLAIM_PATTERNS: { code: string; label: string; re: RegExp; medicalOnly?: boolean }[] = [
  { code: "claim-award", label: "an award or honour", re: /\baward(?:s|ed|-winning)?\b|\bwinn(?:er|ing)\b|\bvoted\b|\bbest[- ]of\b|\bprize\b|\bhonou?red\b/gi },
  { code: "claim-review", label: "a rating or review", re: /\b(?:reviews?|testimonials?|ratings?|rated|stars?|five-star|5-star|recommended by)\b|\bcustomers? (?:say|love|rave)\b/gi },
  { code: "claim-superlative", label: "a superlative", re: /\b(?:best|finest|greatest|top(?:-rated| rated|-notch)?|premier|leading|unmatched|unrivall?ed|world[- ]class|ultimate|perfect)\b|#\s?1\b|\bnumber one\b|\bsecond to none\b/gi },
  { code: "claim-credential", label: "a credential or guarantee", re: /\b(?:certified|licensed|insured|accredited|bonded|guarantee[ds]?|warrant(?:y|ies))\b/gi },
  { code: "claim-ownership", label: "an ownership claim", re: /\b(?:family[- ](?:owned|run|operated)|locally[- ](?:owned|operated)|owner[- ]operated|veteran[- ]owned|woman[- ]owned)\b/gi },
  { code: "claim-experience", label: "a claim about experience or history", re: /\bsince\s+\d{4}\b|\byears? of experience\b|\bdecades?\b|\bgenerations?\b|\blong-?time\b|\blong-standing\b|\bestablished in\b/gi },
  { code: "claim-promo", label: "a promotion or price claim", re: /\b(?:free|discounts?|sales?|special offers?|cheap|affordable|lowest price|best price|deals?)\b/gi },
  { code: "claim-quality", label: "an unverifiable quality claim", re: /\b(?:fresh(?:ly)?|homemade|handmade|authentic|artisan(?:al)?|gourmet|organic|premium|high[- ]quality|top[- ]quality|expert(?:s|ise)?|state[- ]of[- ]the[- ]art)\b/gi },
  { code: "claim-speed", label: "a speed or availability claim", re: /\b(?:fast|quick(?:ly)?|same[- ]day|24\/7|immediate(?:ly)?|on[- ]time|prompt(?:ly)?)\b/gi },
  { code: "claim-health", label: "a health claim", medicalOnly: true, re: /\b(?:cure[sd]?|heal(?:s|ing)?|relie(?:f|ves?)|pain[- ]free|prevent(?:s|ion)?|therap(?:y|eutic)|remed(?:y|ies)|safe(?:ly|ty)?|effective(?:ly)?)\b/gi },
];

/** Claims in the AI-written copy that the owner did not make themselves. */
export function findInventedClaims(copy: SiteCopy, facts: IntakeFacts): CheckIssue[] {
  const issues: CheckIssue[] = [];
  const allowed = lower(factsText(facts));
  const copyText = [
    copy.heroHeadline,
    copy.heroSubheadline,
    copy.aboutTitle,
    ...copy.aboutParagraphs,
    copy.servicesIntro,
    ...copy.serviceBlurbs.map((b) => b.blurb),
    copy.ctaLabel,
    copy.metaDescription,
  ].join("\n");

  for (const { code, label, re, medicalOnly } of CLAIM_PATTERNS) {
    if (medicalOnly && facts.category !== "medical") continue;
    for (const m of copyText.matchAll(re)) {
      const phrase = m[0].toLowerCase();
      if (allowed.includes(phrase)) continue;
      issues.push({ severity: "error", code, message: `The copy contains "${m[0]}", which reads as ${label} the owner did not provide.` });
    }
  }
  for (const m of copyText.matchAll(/\d+/g)) {
    if (!allowed.includes(m[0])) {
      issues.push({ severity: "error", code: "unknown-number", message: `The copy contains the number "${m[0]}", which is not in the owner's facts.` });
    }
  }
  return dedupe(issues);
}

function dedupe(issues: CheckIssue[]): CheckIssue[] {
  const seen = new Set<string>();
  return issues.filter((i) => {
    const key = `${i.code}|${i.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/* ─────────────────────────────── the checks ──────────────────────────── */

const PHONE_RE = /\(?\b\d{3}\)?[\s.\-]*\d{3}[\s.\-]\d{4}\b/g;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PRICE_RE = /\$\s?\d[\d,]*(?:\.\d{1,2})?/g;
const TIME_RE = /\b\d{1,2}(?::\d{2})?\s?(?:a\.?m\.?|p\.?m\.?)(?![a-z])/gi;
const STREET_RE = /\b\d{1,5}\s+(?:[A-Z][\w.'-]*\s+){1,4}(?:St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Dr|Drive|Ln|Lane|Way|Pl|Place|Ct|Court|Pkwy|Parkway|Hwy|Highway|Ter|Terrace)\b\.?/g;
const YEAR_RE = /\b(?:1[89]\d{2}|20\d{2})\b/g;
const YEARS_PHRASE_RE = /\b\d{1,3}\+?\s+years?\b/gi;

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function parseVars(css: string): Record<string, string> {
  const root = /:root\s*{([^}]*)}/.exec(css)?.[1] ?? "";
  const vars: Record<string, string> = {};
  for (const m of root.matchAll(/--([\w-]+)\s*:\s*(#[0-9a-fA-F]{6})/g)) vars[m[1]] = m[2];
  return vars;
}

export function checkSite(html: string, facts: IntakeFacts, copy: SiteCopy): CheckIssue[] {
  const issues: CheckIssue[] = [];
  const err = (code: string, message: string) => issues.push({ severity: "error", code, message });
  const warn = (code: string, message: string) => issues.push({ severity: "warning", code, message });
  const doc = parseHtml(html);
  const allowedText = lower(factsText(facts));
  const el = (name: string) => doc.elements.filter((e) => e.name === name);

  /* ── 5. Blocking: nothing that can run code or load outside content ── */
  for (const e of doc.elements) {
    if (BANNED_TAGS.has(e.name)) err("banned-tag", `The page contains a <${e.name}> element, which is not allowed.`);
    for (const [attr, value] of Object.entries(e.attrs)) {
      if (attr.startsWith("on")) err("inline-handler", `The <${e.name}> element has an inline event handler (${attr}).`);
      if (attr === "style") err("inline-style", `The <${e.name}> element has an inline style attribute.`);
      if (["href", "src", "action", "formaction", "srcset", "poster", "data"].includes(attr) && /^\s*(?:javascript|data|vbscript):/i.test(value)) {
        err("unsafe-url", `The <${e.name}> element has a ${value.split(":")[0]}: URL.`);
      }
    }
    if (e.name === "meta" && e.attrs["http-equiv"]) err("meta-http-equiv", "The page contains <meta http-equiv>, which is not allowed.");
  }
  if (el("style").length > 1) err("multiple-styles", "The page has more than one <style> block.");
  if (/@import|expression\s*\(|javascript:|url\s*\(/i.test(doc.styleText)) err("unsafe-css", "The page's CSS loads outside content or contains unsafe constructs.");

  /* ── 3. HTML structure and accessibility ── */
  if (!doc.doctype) err("doctype", "The page has no <!doctype html>.");
  const htmlEl = el("html")[0];
  if (!htmlEl?.attrs.lang) err("lang", "The <html> element has no lang attribute.");
  if (!el("meta").some((m) => m.attrs.charset)) err("charset", "The page does not declare a character set.");
  const viewport = el("meta").find((m) => m.attrs.name === "viewport")?.attrs.content ?? "";
  if (!viewport) err("viewport", "The page has no viewport meta tag.");
  if (/user-scalable\s*=\s*(?:no|0)|maximum-scale\s*=\s*1(?:\.0)?\b/i.test(viewport)) err("zoom-blocked", "The viewport meta tag blocks zooming.");
  if (!norm(doc.title)) err("title", "The page has no title.");
  if (!el("meta").some((m) => m.attrs.name === "description" && norm(m.attrs.content ?? ""))) err("meta-description", "The page has no description meta tag.");
  if (doc.impliedCloses.length) err("unbalanced-tags", `Some tags are not closed properly: ${[...new Set(doc.impliedCloses)].join(", ")}.`);

  const headings = doc.elements.filter((e) => /^h[1-6]$/.test(e.name));
  const h1s = headings.filter((h) => h.name === "h1");
  if (h1s.length !== 1) err("h1-count", `The page should have exactly one h1 (it has ${h1s.length}).`);
  let previous = 0;
  for (const h of headings) {
    const level = Number(h.name[1]);
    if (previous && level > previous + 1) err("heading-order", `A heading jumps from h${previous} to h${level}.`);
    previous = level;
  }

  const ids = doc.elements.map((e) => e.attrs.id).filter((id): id is string => Boolean(id));
  const idCounts = new Map<string, number>();
  for (const id of ids) idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
  for (const [id, n] of idCounts) if (n > 1) err("duplicate-id", `The id "${id}" is used ${n} times.`);
  const idSet = new Set(ids);

  if (el("main").length !== 1) err("main-landmark", "The page should have exactly one <main>.");
  else if (!idSet.has("main")) err("skip-target", "The <main> element has no id for the skip link.");
  if (!el("a").some((a) => a.attrs.href === "#main")) err("skip-link", "The page has no skip-to-content link.");
  for (const nav of el("nav")) if (!nav.attrs["aria-label"] && !nav.attrs["aria-labelledby"]) err("nav-label", "A <nav> has no accessible name.");
  for (const e of doc.elements) {
    const ref = e.attrs["aria-labelledby"];
    if (ref && !ref.split(/\s+/).every((r) => idSet.has(r))) err("aria-ref", `aria-labelledby on <${e.name}> points to a missing id.`);
  }

  const photoIds = new Set([...facts.photos.map((p) => p.id), ...(facts.logo ? [facts.logo.id] : [])]);
  for (const img of el("img")) {
    if (img.attrs.alt === undefined) err("img-alt", "An image has no alt text.");
    else if (!norm(img.attrs.alt)) warn("img-alt-empty", "An image has empty alt text.");
    const src = img.attrs.src ?? "";
    const file = src.startsWith(ASSET_PATH_PREFIX) ? src.split("/").pop() : undefined;
    if (!file || !photoIds.has(file)) err("img-source", `An image uses a source that is not one of the owner's uploads (${src.slice(0, 60)}).`);
  }

  for (const th of el("th")) if (!th.attrs.scope) warn("th-scope", "A table header cell has no scope.");

  /* contrast, computed from the page's own colours */
  const vars = parseVars(doc.styleText);
  const need = ["bg", "surface", "text", "muted", "accent", "on-accent"];
  if (need.some((n) => !vars[n])) {
    err("contrast-vars", "The page's colours could not be read, so contrast could not be verified.");
  } else {
    const pairs: [string, string, string][] = [
      ["body text on background", vars.text, vars.bg],
      ["body text on cards", vars.text, vars.surface],
      ["secondary text on background", vars.muted, vars.bg],
      ["secondary text on cards", vars.muted, vars.surface],
      ["links on background", vars.accent, vars.bg],
      ["links on cards", vars.accent, vars.surface],
      ["button text", vars["on-accent"], vars.accent],
      ["text on the hero tint", vars.text, mixColors(vars.accent, vars.bg, HERO_TINT)],
      ["secondary text on the hero tint", vars.muted, mixColors(vars.accent, vars.bg, HERO_TINT)],
      ["links on the hero tint", vars.accent, mixColors(vars.accent, vars.bg, HERO_TINT)],
    ];
    for (const [label, fg, bg] of pairs) {
      const ratio = contrastRatio(fg, bg);
      if (ratio < AA_TEXT) err("contrast", `Contrast for ${label} is ${ratio.toFixed(2)}:1; WCAG AA needs ${AA_TEXT}:1.`);
    }
  }

  /* ── 4. Links ── */
  const allowedExternal = new Set([facts.facebookUrl, facts.instagramUrl, facts.actionUrl].filter((u): u is string => Boolean(u)));
  const links = el("a");
  for (const a of links) {
    const href = a.attrs.href;
    const text = norm(a.text);
    if (href === undefined || href.trim() === "" || href.trim() === "#") {
      err("empty-link", "A link has an empty destination.");
      continue;
    }
    if (!text && !a.attrs["aria-label"]) err("link-text", `A link to ${href.slice(0, 40)} has no readable text.`);
    if (/^(?:click here|here|read more|more|link)$/i.test(text)) warn("link-text-vague", `A link says only "${text}".`);
    if (href.startsWith("#")) {
      if (!idSet.has(href.slice(1))) err("broken-anchor", `A link points to ${href}, which does not exist on the page.`);
    } else if (href.startsWith("tel:")) {
      if (!facts.phone || href !== telHref(facts.phone)) err("phone-link", `A tel: link (${href}) is not the owner's phone number.`);
    } else if (href.startsWith("mailto:")) {
      if (!facts.email || href !== `mailto:${facts.email}`) err("email-link", "A mailto: link is not the owner's email address.");
    } else if (href.startsWith("https://")) {
      const host = hostOf(href);
      const isMaps = host === "www.google.com" && href.startsWith("https://www.google.com/maps/");
      if (!isMaps && !allowedExternal.has(href)) err("unknown-link", `A link goes to ${host ?? href.slice(0, 40)}, which the owner did not provide.`);
      if (a.attrs.target === "_blank" && !/noopener/.test(a.attrs.rel ?? "")) err("noopener", "A link opens a new tab without rel=noopener.");
    } else if (href === "/") {
      // Back to the directory.
    } else {
      err("link-scheme", `A link uses an unsupported destination (${href.slice(0, 40)}).`);
    }
  }

  /* ── 1. Facts match exactly ── */
  if (!norm(doc.title).includes(facts.businessName)) err("name-title", `The page title does not contain the business name "${facts.businessName}".`);
  if (!norm(doc.bodyText).includes(facts.businessName)) err("name-missing", "The business name does not appear exactly on the page.");

  const contact = norm(doc.ctxText.contact ?? "");
  if (facts.phone) {
    if (!contact.includes(displayPhone(facts.phone))) err("phone-missing", "The owner's phone number is not shown in the contact section.");
    if (!links.some((a) => a.attrs.href === telHref(facts.phone!))) err("phone-link-missing", "There is no tel: link for the owner's phone number.");
  }
  if (facts.email) {
    if (!contact.includes(facts.email)) err("email-missing", "The owner's email is not shown in the contact section.");
  }
  if (facts.address) {
    if (!contact.includes(displayAddress(facts.address))) err("address-missing", "The owner's address is not shown exactly in the contact section.");
  }
  for (const [label, url] of [["Facebook", facts.facebookUrl], ["Instagram", facts.instagramUrl], ["booking or menu", facts.actionUrl]] as const) {
    if (url && !links.some((a) => a.attrs.href === url)) err("link-missing", `The owner's ${label} link is missing.`);
  }

  const hours = orderedHours(facts.hours);
  if (hours.length) {
    const rows = el("tr").filter((r) => r.ctx === "hours");
    const hoursText = norm(doc.ctxText.hours ?? "");
    for (const h of hours) {
      if (!hoursText.includes(`${h.label} ${h.range}`)) err("hours-mismatch", `The hours for ${h.label} are not exactly "${h.range}" on the page.`);
    }
    if (rows.length !== hours.length) err("hours-extra", `The page lists ${rows.length} days of hours but the owner gave ${hours.length}.`);
  } else if (doc.ctxText.hours) {
    err("hours-invented", "The page shows opening hours but the owner gave none.");
  }

  if (facts.services.length) {
    const items = el("li").filter((l) => l.ctx === "services");
    if (items.length !== facts.services.length) err("services-count", `The page lists ${items.length} services but the owner gave ${facts.services.length}.`);
    facts.services.forEach((s, i) => {
      const text = norm(items[i]?.text ?? "");
      if (!text.includes(s.name)) err("service-missing", `The service "${s.name}" is missing or renamed.`);
      if (s.price && !text.includes(s.price)) err("price-mismatch", `The price for "${s.name}" is not exactly "${s.price}".`);
      if (!s.price && /\$\s?\d/.test(text)) err("price-invented", `"${s.name}" shows a price the owner did not give.`);
    });
  } else if (doc.ctxText.services) {
    err("services-invented", "The page shows services but the owner listed none.");
  }

  /* ── 1b. Nothing that looks like a fact may appear unless it is the owner's ── */
  const visible = norm(doc.bodyText);
  const hrefText = links.map((a) => a.attrs.href ?? "").join(" ");
  const ownPhoneDigits = new Set<string>();
  if (facts.phone) ownPhoneDigits.add(phoneDigits(facts.phone));
  for (const m of factsText(facts).matchAll(PHONE_RE)) ownPhoneDigits.add(phoneDigits(m[0]));
  for (const m of visible.matchAll(PHONE_RE)) {
    if (!ownPhoneDigits.has(phoneDigits(m[0]))) err("unknown-phone", `A phone number (${m[0]}) is on the page but is not the owner's.`);
  }
  for (const m of hrefText.matchAll(/tel:\+?(\d+)/g)) {
    if (!ownPhoneDigits.has(phoneDigits(m[1]))) err("unknown-phone", `A tel: link (${m[1]}) is not the owner's number.`);
  }
  const ownEmails = new Set((factsText(facts).match(EMAIL_RE) ?? []).map((e) => e.toLowerCase()));
  for (const m of `${visible} ${hrefText}`.matchAll(EMAIL_RE)) {
    if (!ownEmails.has(m[0].toLowerCase())) err("unknown-email", `An email address (${m[0]}) is on the page but is not the owner's.`);
  }
  for (const m of visible.matchAll(PRICE_RE)) {
    if (!allowedText.includes(lower(m[0]))) err("unknown-price", `A price (${m[0]}) is on the page but is not one the owner gave.`);
  }
  const outsideHours = norm(Object.entries(doc.ctxText).filter(([k]) => k !== "hours").map(([, v]) => v).join(" "));
  for (const m of outsideHours.matchAll(TIME_RE)) {
    if (!allowedText.includes(lower(m[0]))) err("unknown-time", `A time (${m[0]}) is on the page outside the hours table and the owner did not give it.`);
  }
  // A phone number or ZIP just before a name like "Juniper Lane Café" is not a street address,
  // so the owner's name and every phone number are cut out before looking for one.
  const forStreets = visible.replaceAll(facts.businessName, " | ").replace(PHONE_RE, " | ");
  for (const m of forStreets.matchAll(STREET_RE)) {
    if (!allowedText.includes(lower(m[0]).replace(/\.$/, ""))) err("unknown-address", `A street address (${m[0]}) is on the page but is not the owner's.`);
  }
  for (const m of visible.matchAll(YEAR_RE)) {
    if (!allowedText.includes(m[0])) err("unknown-year", `The year ${m[0]} is on the page but the owner did not give it.`);
  }
  for (const m of visible.matchAll(YEARS_PHRASE_RE)) {
    if (!allowedText.includes(lower(m[0]))) err("unknown-years", `"${m[0]}" is on the page but the owner did not state it.`);
  }

  /* ── 2. Invented claims in the AI's copy ── */
  issues.push(...findInventedClaims(copy, facts));

  return dedupe(issues);
}

export const hasErrors = (issues: CheckIssue[]) => issues.some((i) => i.severity === "error");
export const errorMessages = (issues: CheckIssue[]) => issues.filter((i) => i.severity === "error").map((i) => i.message);
