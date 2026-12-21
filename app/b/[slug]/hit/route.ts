import { after } from "next/server";
import { z } from "zod";

import { CLICK_ACTIONS } from "@/lib/analytics/types";
import { assertSameOrigin, clientIp } from "@/lib/server/sites/http";
import { POLICIES } from "@/lib/server/sites/limits";
import { clickCounter, getRuntime } from "@/lib/server/sites/runtime";
import { slugSchema } from "@/lib/sites/schemas";

/**
 * POST /b/:slug/hit?a=call|directions|order — the browser's `ping` when someone
 * follows one of those links on a published page. Always answers 204.
 */
export async function POST(req: Request, ctx: RouteContext<"/b/[slug]/hit">) {
  const { slug } = await ctx.params;
  const action = z.enum(CLICK_ACTIONS).safeParse(new URL(req.url).searchParams.get("a"));
  try {
    assertSameOrigin(req);
    const rt = getRuntime();
    if (action.success && slugSchema.safeParse(slug).success && (await rt.limiter.checkAsync(`track:ip:${clientIp(req)}`, POLICIES.trackIp)).ok) {
      const page = await rt.service.servePage(slug);
      if (page.status === 200 && page.businessId) after(clickCounter(req, page.businessId, action.data, "website"));
    }
  } catch {
    /* counting never matters enough to show an error */
  }
  return new Response(null, { status: 204 });
}
