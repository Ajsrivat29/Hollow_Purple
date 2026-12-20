/**
 * Turns the owner's facts plus the AI's copy into a page.
 *
 * This is the "Builder". The AI never writes HTML. It writes short pieces of
 * copy, and this deterministic code places them in a fixed, accessible layout
 * and inserts the owner's facts (name, phone, address, hours, prices) itself.
 * Every value is escaped. There are no scripts, forms, iframes or inline
 * event handlers, and styles come from constants here, not from the model.
 *
 * Pure and isomorphic: the browser uses it for the live preview, and the
 * server uses it to build what gets saved and published.
 */
import { fitAccent, HERO_TINT, readableOn } from "./color.ts";
import {
  directionsHref,
  displayAddress,
  displayPhone,
  escapeHtml as esc,
  orderedHours,
  telHref,
} from "./format.ts";
import type { IntakeFacts, Plan, SectionId, SiteCopy } from "./schemas.ts";
import { TEMPLATES } from "./templates.ts";

export interface RenderOptions {
  /** URL of an uploaded photo, given its id. */
  assetUrl: (photoId: string) => string;
  /** False adds noindex (previews, unclaimed drafts). */
  indexable?: boolean;
}

export interface RenderedSite {
  /** The whole document. */
  html: string;
  /** Everything between <body> and </body>. This is what gets sanitized. */
  bodyHtml: string;
  /** Everything between <head> and </head>. Built from constants and escaped values. */
  head: string;
  /** Sections actually shown, in order. */
  sections: SectionId[];
}

const DEFAULT_ORDER: SectionId[] = ["about", "services", "gallery", "hours", "contact"];

export function hasContact(facts: IntakeFacts): boolean {
  return Boolean(facts.phone || facts.email || facts.address || facts.facebookUrl || facts.instagramUrl || facts.actionUrl);
}

/** Sections that have something to show. */
export function availableSections(facts: IntakeFacts, copy: SiteCopy): SectionId[] {
  const out: SectionId[] = [];
  if (copy.aboutParagraphs.length > 0 || facts.established) out.push("about");
  if (facts.services.length > 0) out.push("services");
  if (facts.photos.length > 0) out.push("gallery");
  if (orderedHours(facts.hours).length > 0) out.push("hours");
  if (hasContact(facts)) out.push("contact");
  return out;
}

/** Plan order first, then anything the plan left out. Sections with nothing to show are dropped. */
export function orderSections(facts: IntakeFacts, copy: SiteCopy, plan?: Plan): SectionId[] {
  const available = new Set(availableSections(facts, copy));
  const wanted = [...(plan?.sections ?? []), ...DEFAULT_ORDER];
  const out: SectionId[] = [];
  for (const id of wanted) if (available.has(id) && !out.includes(id)) out.push(id);
  return out;
}

/** The main button: the owner's own link first, then phone, then email. */
export function primaryAction(facts: IntakeFacts): string | null {
  if (facts.actionUrl) return facts.actionUrl;
  if (facts.phone) return telHref(facts.phone);
  if (facts.email) return `mailto:${facts.email}`;
  if (facts.address) return directionsHref(facts.address);
  return null;
}

function styleSheet(vars: Record<string, string>): string {
  const root = Object.entries(vars)
    .map(([k, v]) => `--${k}:${v}`)
    .join(";");
  return `:root{${root};color-scheme:light}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--text);font:17px/1.65 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-text-size-adjust:100%}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}*{animation:none!important;transition:none!important}}
a{color:var(--accent);text-underline-offset:3px}
a:focus-visible{outline:3px solid var(--accent);outline-offset:3px;border-radius:4px}
.wrap{max-width:960px;margin:0 auto;padding:0 20px}
.skip{position:absolute;left:-999px;top:8px;background:var(--surface);color:var(--text);padding:10px 14px;border-radius:8px;z-index:10}
.skip:focus{left:8px}
.site-header{background:var(--surface);border-bottom:1px solid var(--line)}
.bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 20px;padding-top:12px;padding-bottom:12px}
.brand{display:inline-flex;align-items:center;gap:10px;font-weight:700;font-size:1.05rem;color:var(--text);text-decoration:none}
.brand img{height:36px;width:auto;border-radius:6px}
.site-header ul{display:flex;flex-wrap:wrap;gap:4px 18px;list-style:none;margin:0;padding:0}
.site-header li a{display:inline-block;padding:8px 2px;font-size:.95rem;text-decoration:none}
.site-header li a:hover{text-decoration:underline}
.hero{padding:56px 0 48px;background:linear-gradient(180deg,color-mix(in srgb,var(--accent) ${HERO_TINT * 100}%,var(--bg)),var(--bg))}
.eyebrow{margin:0 0 10px;font-size:.85rem;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);font-weight:600}
.hero h1{margin:0 0 14px;font-size:clamp(2rem,6vw,3.1rem);line-height:1.12;letter-spacing:-.02em}
.lead{margin:0 0 8px;font-size:1.15rem;color:var(--text);max-width:40em}
.tagline{margin:0 0 20px;color:var(--muted);font-style:italic}
.actions{display:flex;flex-wrap:wrap;gap:12px;margin-top:22px}
.btn{display:inline-block;padding:13px 22px;border-radius:999px;font-weight:650;text-decoration:none;border:2px solid var(--accent);min-height:48px}
.btn-primary{background:var(--accent);color:var(--on-accent)}
.btn-secondary{background:transparent;color:var(--accent)}
section.block{padding:44px 0;border-top:1px solid var(--line)}
section.block h2{margin:0 0 14px;font-size:1.6rem;letter-spacing:-.01em}
.block p{margin:0 0 14px;max-width:44em}
.services{list-style:none;margin:18px 0 0;padding:0;display:grid;gap:12px}
.services li{background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:16px 18px}
.services h3{margin:0;font-size:1.08rem;display:flex;justify-content:space-between;gap:16px}
.price{font-weight:700;white-space:nowrap}
.services p{margin:6px 0 0;color:var(--muted)}
.gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px;margin:0;padding:0;list-style:none}
.gallery img{display:block;width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:14px;background:var(--line)}
.hours{border-collapse:collapse;width:100%;max-width:460px;background:var(--surface);border:1px solid var(--line);border-radius:14px;overflow:hidden}
.hours caption{text-align:left;padding:0 0 8px;color:var(--muted);font-size:.9rem}
.hours th,.hours td{text-align:left;padding:10px 14px;border-top:1px solid var(--line);font-weight:500}
.hours tr:first-child th,.hours tr:first-child td{border-top:0}
.hours th{font-weight:650}
.contact{font-style:normal;display:grid;gap:8px}
.contact a{overflow-wrap:anywhere}
.notice{margin-top:18px;padding:12px 16px;border-radius:12px;background:var(--surface);border:1px solid var(--line)}
.site-footer{padding:30px 0 48px;border-top:1px solid var(--line);color:var(--muted);font-size:.92rem}
.site-footer p{margin:0 0 6px}
#essex-banner-slot:empty{display:none}
.draft-banner{padding:12px 20px;background:#fff3cd;color:#3d2e00;border-bottom:1px solid #e6c870;font-size:.95rem}
.draft-banner a{color:#3d2e00;font-weight:600}
@media (max-width:560px){.hero{padding:40px 0 36px}.btn{width:100%;text-align:center}}`;
}

/** The part of the page that comes from constants and the owner's accent colour. */
function buildHead(facts: IntakeFacts, copy: SiteCopy, indexable: boolean): string {
  const t = TEMPLATES[facts.category];
  const accent = fitAccent(facts.accentColor ?? t.palette.accent, t.palette.bg, [t.palette.text, t.palette.muted]);
  const css = styleSheet({
    bg: t.palette.bg,
    surface: t.palette.surface,
    text: t.palette.text,
    muted: t.palette.muted,
    accent,
    "on-accent": readableOn(accent),
    line: t.palette.line,
  });
  const where = facts.address ? ` | ${facts.address.town}, ${facts.address.state}` : "";
  return [
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width, initial-scale=1">`,
    `<title>${esc(facts.businessName + where)}</title>`,
    `<meta name="description" content="${esc(copy.metaDescription)}">`,
    `<meta name="robots" content="${indexable ? "index,follow" : "noindex,nofollow"}">`,
    `<meta name="referrer" content="strict-origin-when-cross-origin">`,
    `<style>${css}</style>`,
  ].join("\n");
}

const SECTION_NAV: Record<SectionId, string> = {
  about: "About",
  services: "",
  gallery: "Photos",
  hours: "Hours",
  contact: "Contact",
};

function paragraphs(text: string[]): string {
  return text.map((p) => `<p>${esc(p)}</p>`).join("\n");
}

function renderSections(facts: IntakeFacts, copy: SiteCopy, opts: RenderOptions): Record<SectionId, string> {
  const t = TEMPLATES[facts.category];

  const about = `<section class="block" id="about" aria-labelledby="about-title"><div class="wrap">
<h2 id="about-title">${esc(copy.aboutTitle || t.aboutHeading)}</h2>
${paragraphs(copy.aboutParagraphs)}
${facts.established ? `<p>Established ${facts.established}.</p>` : ""}
</div></section>`;

  const blurbs = new Map(copy.serviceBlurbs.map((b) => [b.index, b.blurb]));
  const items = facts.services
    .map((s, i) => {
      // The owner's own words. The AI's blurb only replaces a description the owner wrote.
      const text = s.description ? (blurbs.get(i) ?? s.description) : "";
      return `<li><h3><span>${esc(s.name)}</span>${s.price ? `<span class="price">${esc(s.price)}</span>` : ""}</h3>${text ? `<p>${esc(text)}</p>` : ""}</li>`;
    })
    .join("\n");
  const services = `<section class="block" id="services" aria-labelledby="services-title"><div class="wrap">
<h2 id="services-title">${esc(t.servicesHeading)}</h2>
${copy.servicesIntro ? `<p>${esc(copy.servicesIntro)}</p>` : ""}
<ul class="services">
${items}
</ul>
</div></section>`;

  const gallery = `<section class="block" id="gallery" aria-labelledby="gallery-title"><div class="wrap">
<h2 id="gallery-title">Photos</h2>
<ul class="gallery">
${facts.photos.map((p) => `<li><img src="${esc(opts.assetUrl(p.id))}" alt="${esc(p.alt)}" loading="lazy"></li>`).join("\n")}
</ul>
</div></section>`;

  const rows = orderedHours(facts.hours)
    .map((h) => `<tr><th scope="row">${esc(h.label)}</th><td>${esc(h.range)}</td></tr>`)
    .join("\n");
  const hours = `<section class="block" id="hours" aria-labelledby="hours-title"><div class="wrap">
<h2 id="hours-title">Hours</h2>
<table class="hours"><caption>Opening hours</caption>
<tbody>
${rows}
</tbody></table>
</div></section>`;

  const lines: string[] = [];
  if (facts.address) {
    lines.push(
      `<p>${esc(displayAddress(facts.address))}<br><a href="${esc(directionsHref(facts.address))}" target="_blank" rel="noopener noreferrer">Get directions</a></p>`,
    );
  }
  if (facts.phone) lines.push(`<p><a href="${esc(telHref(facts.phone))}">${esc(displayPhone(facts.phone))}</a></p>`);
  if (facts.email) lines.push(`<p><a href="mailto:${esc(facts.email)}">${esc(facts.email)}</a></p>`);
  const links: string[] = [];
  if (facts.actionUrl) links.push(`<a href="${esc(facts.actionUrl)}" target="_blank" rel="noopener noreferrer">${esc(facts.category === "restaurant" ? "Menu and ordering" : "Online booking and info")}</a>`);
  if (facts.facebookUrl) links.push(`<a href="${esc(facts.facebookUrl)}" target="_blank" rel="noopener noreferrer">Facebook</a>`);
  if (facts.instagramUrl) links.push(`<a href="${esc(facts.instagramUrl)}" target="_blank" rel="noopener noreferrer">Instagram</a>`);
  if (links.length) lines.push(`<p>${links.join(" · ")}</p>`);
  const contact = `<section class="block" id="contact" aria-labelledby="contact-title"><div class="wrap">
<h2 id="contact-title">Find us</h2>
<address class="contact">
${lines.join("\n")}
</address>
${t.notice ? `<p class="notice">${esc(t.notice)}</p>` : ""}
</div></section>`;

  return { about, services, gallery, hours, contact };
}

export function renderSite(facts: IntakeFacts, copy: SiteCopy, plan: Plan | undefined, opts: RenderOptions): RenderedSite {
  const t = TEMPLATES[facts.category];
  const sections = orderSections(facts, copy, plan);
  const parts = renderSections(facts, copy, opts);
  const head = buildHead(facts, copy, opts.indexable ?? true);

  const action = primaryAction(facts);
  const eyebrow = [t.eyebrow, facts.address ? `${facts.address.town}, ${facts.address.state}` : ""].filter(Boolean).join(" · ");
  const nav = sections
    .map((id) => ({ id, label: id === "services" ? t.servicesHeading : SECTION_NAV[id] }))
    .map((n) => `<li><a href="#${n.id}">${esc(n.label)}</a></li>`)
    .join("");

  const heroActions = [
    action ? `<a class="btn btn-primary" href="${esc(action)}"${action.startsWith("https://") ? ' target="_blank" rel="noopener noreferrer"' : ""}>${esc(copy.ctaLabel || t.defaultCta)}</a>` : "",
    facts.phone && action !== telHref(facts.phone) ? `<a class="btn btn-secondary" href="${esc(telHref(facts.phone))}">Call ${esc(displayPhone(facts.phone))}</a>` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const logo = facts.logo ? `<img src="${esc(opts.assetUrl(facts.logo.id))}" alt="${esc(facts.logo.alt)}">` : "";

  const bodyHtml = `<a class="skip" href="#main">Skip to main content</a>
<div id="essex-banner-slot"></div>
<header class="site-header"><div class="wrap bar">
<a class="brand" href="#top">${logo}<span>${esc(facts.businessName)}</span></a>
${nav ? `<nav aria-label="Page sections"><ul>${nav}</ul></nav>` : ""}
</div></header>
<main id="main">
<section class="hero" id="top" aria-labelledby="hero-title"><div class="wrap">
<p class="eyebrow">${esc(eyebrow)}</p>
<h1 id="hero-title">${esc(copy.heroHeadline)}</h1>
${copy.heroSubheadline ? `<p class="lead">${esc(copy.heroSubheadline)}</p>` : ""}
${facts.tagline ? `<p class="tagline">${esc(facts.tagline)}</p>` : ""}
${heroActions ? `<div class="actions">${heroActions}</div>` : ""}
</div></section>
${sections.map((id) => parts[id]).join("\n")}
</main>
<footer class="site-footer"><div class="wrap">
<p>${esc(facts.businessName)}</p>
<p><a href="/">Listed on Essex Local</a></p>
</div></footer>`;

  return { html: buildDocument(head, bodyHtml), bodyHtml, head, sections };
}

export function buildDocument(head: string, bodyHtml: string): string {
  return `<!doctype html>\n<html lang="en">\n<head>\n${head}\n</head>\n<body>\n${bodyHtml}\n</body>\n</html>\n`;
}
