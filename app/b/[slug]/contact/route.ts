import { formReply } from "@/lib/server/radar/form";
import { assertSameOrigin, clientIp, HttpError } from "@/lib/server/sites/http";
import { NOT_FOUND_PAGE, publishedPageHeaders } from "@/lib/server/sites/page-headers";
import { getRuntime } from "@/lib/server/sites/runtime";
import { slugSchema } from "@/lib/sites/schemas";

/** The longest message in any alphabet, once form-encoded. */
const MAX_FORM_BYTES = 24_000;

const page = (html: string, status: number) => new Response(html, { status, headers: publishedPageHeaders(false) });
const sorry = (slug: string, text: string, status: number) => page(formReply(slug, "Your message wasn’t sent", `${text} Your browser’s Back button keeps what you typed.`, "Back to the page"), status);
const missing = () => page(NOT_FOUND_PAGE, 404);

/** GET /b/:slug/contact?sent=1 — the thank-you page. */
export async function GET(req: Request, ctx: RouteContext<"/b/[slug]/contact">) {
  const { slug } = await ctx.params;
  if (!slugSchema.safeParse(slug).success) return missing();
  if (new URL(req.url).searchParams.get("sent") !== "1") return new Response(null, { status: 303, headers: { Location: `/b/${slug}#message` } });
  return page(formReply(slug, "Message sent", "Thank you. It has been passed to the owner.", "Back to the page"), 200);
}

/** POST /b/:slug/contact — the message form on a published website. Public, so rate limited and distrusted. */
export async function POST(req: Request, ctx: RouteContext<"/b/[slug]/contact">) {
  const { slug } = await ctx.params;
  if (!slugSchema.safeParse(slug).success) return missing();
  const ip = clientIp(req);
  try {
    assertSameOrigin(req);
    if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/x-www-form-urlencoded")) return sorry(slug, "That request wasn’t from the form.", 415);
    if (Number(req.headers.get("content-length") ?? "0") > MAX_FORM_BYTES) return sorry(slug, "That message is too long.", 413);
    const text = await req.text();
    if (text.length > MAX_FORM_BYTES) return sorry(slug, "That message is too long.", 413);
    const result = await getRuntime().radar.submitForm(slug, Object.fromEntries(new URLSearchParams(text)), { ip });
    // Redirected, so reloading the thank-you page doesn't send it twice.
    if (result.ok) return new Response(null, { status: 303, headers: { Location: `/b/${slug}/contact?sent=1`, "Cache-Control": "no-store" } });
    return sorry(slug, result.message ?? "Please try again.", result.status);
  } catch (err) {
    if (err instanceof HttpError) return sorry(slug, err.message, err.status);
    console.error("[radar] event=form_failed error=" + (err as Error).name);
    return sorry(slug, "Something went wrong. Please try again, or call instead.", 500);
  }
}
