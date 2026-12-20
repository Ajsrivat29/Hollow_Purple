import { after } from "next/server";

import { addClickPings } from "@/lib/server/analytics/ingest";
import { addContactForm } from "@/lib/server/radar/form";
import { GONE_PAGE, NOT_FOUND_PAGE, publishedPageHeaders } from "@/lib/server/sites/page-headers";
import { getRuntime, visitCounter } from "@/lib/server/sites/runtime";
import { slugSchema } from "@/lib/sites/schemas";

/**
 * GET /b/:slug — a published shop page (or a labelled, unindexed unclaimed
 * draft). Served from the same app, with a policy that blocks all scripts. The
 * owner's message form (Reply Radar) is added here when it is switched on.
 */
export async function GET(req: Request, ctx: RouteContext<"/b/[slug]">) {
  const { slug } = await ctx.params;
  if (!slugSchema.safeParse(slug).success) {
    return new Response(NOT_FOUND_PAGE, { status: 404, headers: publishedPageHeaders(false) });
  }
  const rt = getRuntime();
  const page = await rt.service.servePage(slug);
  if (page.status === 200 && page.html) {
    if (page.businessId) after(visitCounter(req, page.businessId, "website"));
    const counted = page.businessId ? addClickPings(page.html, slug) : page.html;
    // Only published pages, and only while their owner has the form switched on. The page shows either way.
    const form = page.indexable && (await rt.radar.formAt(slug).catch(() => null)) !== null;
    return new Response(form ? addContactForm(counted, slug) : counted, { status: 200, headers: publishedPageHeaders(page.indexable, { form }) });
  }
  return new Response(page.status === 410 ? GONE_PAGE : NOT_FOUND_PAGE, { status: page.status, headers: publishedPageHeaders(false) });
}
