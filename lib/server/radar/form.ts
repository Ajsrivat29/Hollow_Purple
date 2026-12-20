/**
 * The message form on a published website, for owners who switched it on.
 * Added when the page is served, never stored in it, and needs no scripts: a
 * plain form that posts back to this site.
 *
 * Relative imports with extensions so Node scripts can import this file.
 */
import { FORM_MESSAGE_MAX } from "../../radar/types.ts";

const STYLE = `<style>.msg{display:grid;gap:6px;max-width:520px}.msg label{font-weight:650;margin-top:8px}.msg input,.msg textarea{font:inherit;width:100%;min-height:48px;padding:11px 13px;border:1px solid var(--muted);border-radius:12px;background:var(--surface);color:var(--text)}.msg textarea{resize:vertical}.msg input:focus-visible,.msg textarea:focus-visible,.msg button:focus-visible{outline:3px solid var(--accent);outline-offset:2px}.msg .hint{margin:0;color:var(--muted);font-size:.9rem}.msg button{justify-self:start;margin-top:14px;cursor:pointer;font:inherit;font-weight:650}.msg .trap{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}@media (max-width:560px){.msg button{justify-self:stretch}}</style>`;

/** `slug` has already passed the slug rules: lower-case letters, digits and hyphens. */
const section = (slug: string) => `<section class="block" id="message" aria-labelledby="message-title"><div class="wrap">
<h2 id="message-title">Send a message</h2>
<p>Your message goes to the owner of this business through Essex Local. They may use AI tools to sort messages and draft replies.</p>
<form class="msg" method="post" action="/b/${slug}/contact">
<label for="msg-name">Your name</label>
<input id="msg-name" name="name" required maxlength="80" autocomplete="name">
<label for="msg-email">Email</label>
<input id="msg-email" name="email" type="email" maxlength="120" autocomplete="email" aria-describedby="msg-reach">
<label for="msg-phone">Phone</label>
<input id="msg-phone" name="phone" type="tel" maxlength="30" autocomplete="tel" aria-describedby="msg-reach">
<p class="hint" id="msg-reach">Give an email address or a phone number, so they can reply.</p>
<label for="msg-text">Message</label>
<textarea id="msg-text" name="message" required maxlength="${FORM_MESSAGE_MAX}" rows="5"></textarea>
<div class="trap" aria-hidden="true"><label for="msg-website">Leave this empty</label><input id="msg-website" name="website" tabindex="-1" autocomplete="off"></div>
<button class="btn btn-primary" type="submit">Send message</button>
</form>
</div></section>
`;

export function addContactForm(html: string, slug: string): string {
  const footer = '<footer class="site-footer">';
  const at = html.includes(footer) ? footer : "</body>";
  if (!html.includes(at)) return html;
  return html.replace("</head>", () => `${STYLE}</head>`).replace(at, () => `${section(slug)}${at}`);
}

const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** What the visitor sees afterwards. Nothing they typed is shown back. */
export function formReply(slug: string, title: string, text: string, linkText: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title><style>body{font:17px/1.6 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 20px;color:#1d1d1f}a{color:#0a7a5a;display:inline-block;padding:10px 0}</style></head><body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p><p><a href="/b/${slug}">${escapeHtml(linkText)}</a></p></main></body></html>`;
}
