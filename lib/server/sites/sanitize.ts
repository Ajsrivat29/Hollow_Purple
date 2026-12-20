/**
 * HTML sanitizer for everything we save. Defense in depth: the renderer already
 * escapes every value and writes no scripts, and this strips anything that
 * should never be there anyway (scripts, handlers, styles in attributes,
 * unknown tags, javascript:/data: URLs).
 *
 * Only the <body> goes through it. The <head> comes from constants plus
 * escaped values and is checked separately.
 */
import sanitizeHtml from "sanitize-html";

const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    "a", "address", "br", "caption", "div", "figcaption", "figure", "footer", "h1", "h2", "h3", "h4", "header", "img",
    "li", "main", "nav", "ol", "p", "section", "small", "span", "strong", "em", "table", "tbody", "td", "th", "thead",
    "tr", "ul", "time",
  ],
  allowedAttributes: {
    a: ["href", "target", "rel", "class", "id", "aria-label"],
    img: ["src", "alt", "loading", "class"],
    th: ["scope", "class"],
    td: ["class", "colspan"],
    "*": ["class", "id", "aria-label", "aria-labelledby"],
  },
  allowedSchemes: ["https", "tel", "mailto"],
  allowedSchemesAppliedToAttributes: ["href", "src"],
  allowProtocolRelative: false,
  disallowedTagsMode: "discard",
  // Opening a new tab must never hand the opener to the destination.
  transformTags: {
    a: (tagName, attribs) => {
      if (attribs.target && attribs.target !== "_blank") delete attribs.target;
      if (attribs.target === "_blank") attribs.rel = "noopener noreferrer";
      return { tagName, attribs };
    },
  },
};

export function sanitizeBody(html: string): string {
  return sanitizeHtml(html, OPTIONS);
}

/** Visible text only, for comparing before and after sanitizing. */
export function textOnly(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}
