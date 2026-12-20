/**
 * Headers for pages we publish for shop owners. They are static pages with no
 * scripts, so the policy is as strict as it can be: nothing may load except our
 * own photos and the inline stylesheet, nothing may frame the page, and nothing
 * can be submitted unless the owner added the message form (and then only here).
 */
export function publishedPageHeaders(indexable: boolean, options: { form?: boolean } = {}): Record<string, string> {
  return {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy":
      // connect-src is only for the click counter's `ping` links: with no scripts allowed, nothing else can use it.
      `default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action ${options.form ? "'self'" : "'none'"}; frame-ancestors 'none'`,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    ...(indexable
      ? { "Cache-Control": "public, max-age=60, stale-while-revalidate=300" }
      : { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" }),
  };
}

export const ASSET_HEADERS: Record<string, string> = {
  "Content-Security-Policy": "default-src 'none'; sandbox",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cache-Control": "public, max-age=31536000, immutable",
};

const note = (title: string, text: string) =>
  `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${title} — Essex Local</title>
<style>
  :root{color-scheme:light dark;--bg:#f9f4e9;--paper:#fffdf7;--ink:#242b21;--line:#ded4bf;--accent:#30533f}
  @media(prefers-color-scheme:dark){:root{--bg:#1c231d;--paper:#252e25;--ink:#faf0dd;--line:#4a5346;--accent:#b3d3a9}}
  body{margin:0;padding:clamp(1rem,8vw,5rem) 1rem;background:var(--bg);color:var(--ink);font:1rem/1.65 system-ui,sans-serif}
  main{max-width:32rem;margin:auto;padding:clamp(1.25rem,5vw,2.5rem);border:1px solid var(--line);border-radius:1.25rem;background:var(--paper)}
  h1{margin:0;font:600 clamp(1.9rem,7vw,3rem)/1.12 Georgia,serif;letter-spacing:-.03em}
  a{display:inline-block;color:var(--accent);font-weight:600;text-underline-offset:.2em}
  a:focus-visible{outline:2px solid var(--accent);outline-offset:4px}
</style></head>
<body><main><h1>${title}</h1><p>${text}</p><a href="/">Back to Essex Local</a></main></body></html>`;

export const NOT_FOUND_PAGE = note("Page not found", "There is no website at this address.");
export const GONE_PAGE = note("This page has been removed", "The owner or Essex Local took this page down.");
