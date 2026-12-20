/**
 * One wrapper for every /api/sites route: same-origin check, caller lookup,
 * error mapping, and (optionally) setting the owner-session cookie.
 */
import { assertSameOrigin, toResponse } from "./http.ts";
import { callerFrom, getRuntime, sessionCookie } from "./runtime.ts";
import type { Caller, SitesService } from "./service.ts";
import type { OwnerSession } from "./session.ts";

interface Handled {
  body: unknown;
  status?: number;
  /** Set when the owner session changed (verified, or signed out). */
  session?: OwnerSession;
}

export async function handleSites(
  req: Request,
  options: { mutating: boolean },
  fn: (ctx: { svc: SitesService; caller: Caller }) => Promise<Handled>,
): Promise<Response> {
  try {
    if (options.mutating) assertSameOrigin(req);
    const rt = getRuntime();
    const out = await fn({ svc: rt.service, caller: await callerFrom(req, rt) });
    const headers = new Headers({ "Cache-Control": "no-store" });
    if (out.session) headers.append("Set-Cookie", sessionCookie(out.session, rt));
    return Response.json(out.body, { status: out.status ?? 200, headers });
  } catch (err) {
    return toResponse(err);
  }
}
