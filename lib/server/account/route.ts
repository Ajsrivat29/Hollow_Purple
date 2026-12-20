/**
 * One wrapper for every /api/account route: cross-site check, the session
 * cookie, error mapping and no-store responses.
 */
import { EnvError } from "../env.ts";
import { assertBrowserOrigin, clientIp, jsonError, toResponse } from "../sites/http.ts";
import { getRuntime } from "../sites/runtime.ts";
import { readCookie } from "../sites/session.ts";
import { ACCOUNT_COOKIE } from "./session.ts";

interface Context {
  rt: ReturnType<typeof getRuntime>;
  caller: { ip: string };
  /** The account session token the browser sent, if any. */
  token: string | undefined;
}

interface Handled {
  body: unknown;
  status?: number;
  cookies?: string[];
}

export async function handleAccount(req: Request, options: { mutating: boolean }, fn: (ctx: Context) => Promise<Handled | Response>): Promise<Response> {
  // Outside the try: at build time Next throws here to mark the route dynamic, and that must not be caught.
  const token = readCookie(req.headers.get("cookie"), ACCOUNT_COOKIE);
  try {
    if (options.mutating) assertBrowserOrigin(req);
    const out = await fn({ rt: getRuntime(), caller: { ip: clientIp(req) }, token });
    if (out instanceof Response) return out; // a file download, built by the route
    const headers = new Headers({ "Cache-Control": "no-store" });
    for (const cookie of out.cookies ?? []) headers.append("Set-Cookie", cookie);
    return Response.json(out.body, { status: out.status ?? 200, headers });
  } catch (err) {
    if (err instanceof EnvError) {
      console.error(`[auth] ${err.message}`);
      return jsonError("UPSTREAM_ERROR", "Sign-in isn't set up yet. Please try again later.", 503);
    }
    return toResponse(err);
  }
}
