/**
 * Facts + copy → a finished, sanitized, checked page.
 * The single place that turns structured data into the HTML we save and serve.
 */
import { checkSite } from "../../sites/checks.ts";
import { assetUrlFor } from "../../sites/format.ts";
import { buildDocument, renderSite } from "../../sites/render.ts";
import type { CheckIssue, IntakeFacts, Plan, SectionId, SiteCopy } from "../../sites/schemas.ts";
import { sanitizeBody, textOnly } from "./sanitize.ts";

export interface BuiltPage {
  html: string;
  issues: CheckIssue[];
  sections: SectionId[];
}

export function buildPage(input: {
  businessId: string;
  facts: IntakeFacts;
  copy: SiteCopy;
  plan?: Plan | undefined;
  /** False for previews and unclaimed drafts (adds noindex). */
  indexable: boolean;
}): BuiltPage {
  const { businessId, facts, copy, plan, indexable } = input;
  const rendered = renderSite(facts, copy, plan, {
    assetUrl: (photoId) => assetUrlFor(businessId, photoId),
    indexable,
  });
  const body = sanitizeBody(rendered.bodyHtml);
  const html = buildDocument(rendered.head, body);
  const issues = checkSite(html, facts, copy);
  // Our own renderer should never emit anything the sanitizer removes. If it did, say so.
  if (textOnly(body) !== textOnly(rendered.bodyHtml)) {
    issues.push({
      severity: "error",
      code: "sanitizer-removed-content",
      message: "Some page content was removed by the HTML sanitizer, so the page was not saved as written.",
    });
  }
  return { html, issues, sections: rendered.sections };
}
