import { after } from "next/server";
import { z } from "zod";

import { CLICK_ACTIONS } from "@/lib/analytics/types";
import { assertBrowserOrigin, clientIp, readJson, toResponse } from "@/lib/server/sites/http";
import { POLICIES } from "@/lib/server/sites/limits";
import { clickCounter, getRuntime } from "@/lib/server/sites/runtime";
import { businessIdSchema } from "@/lib/sites/schemas";

const schema = z.strictObject({ businessId: businessIdSchema, action: z.enum(CLICK_ACTIONS) });

/**
 * POST /api/track — a visitor used a button on a directory listing. Public and
 * write only: it adds one to the count of a claimed business and answers
 * nothing either way.
 */
export async function POST(req: Request) {
  try {
    assertBrowserOrigin(req);
    await getRuntime().limiter.enforceAsync([[`track:ip:${clientIp(req)}`, POLICIES.trackIp]]);
    const { businessId, action } = await readJson(req, schema, 500);
    after(clickCounter(req, businessId, action, "listing"));
    return new Response(null, { status: 204 });
  } catch (err) {
    return toResponse(err);
  }
}
