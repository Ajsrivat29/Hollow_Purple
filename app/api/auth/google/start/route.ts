import { FLOW_COOKIE, flowCookie, newFlow, reopenFlow, sealFlow } from "@/lib/server/auth/google";
import { homeStart, redirect, redirectUri } from "@/lib/server/auth/route";
import { clientIp } from "@/lib/server/sites/http";
import { POLICIES } from "@/lib/server/sites/limits";
import { getRuntime } from "@/lib/server/sites/runtime";
import { readCookie } from "@/lib/server/sites/session";

/** GET /api/auth/google/start — sends the browser to Google, remembering this attempt in a signed cookie. */
export async function GET(req: Request) {
  // Outside the try: at build time Next throws here to mark the route dynamic, and that must not be caught.
  const ip = clientIp(req);
  try {
    const rt = getRuntime();
    if (!rt.google) return redirect("/account?google=unavailable");
    const home = homeStart(req, rt.env.google?.appUrl, "/api/auth/google/start");
    if (home) return redirect(home);
    if (!(await rt.limiter.checkAsync(`auth:google:start:${ip}`, POLICIES.googleStartIp)).ok) return redirect("/account?google=busy");
    // An attempt already open in this browser is carried on, so a double click or a second tab doesn't spoil the first.
    const flow = reopenFlow(readCookie(req.headers.get("cookie"), FLOW_COOKIE), rt.secret) ?? newFlow();
    return redirect(rt.google.authorizeUrl(flow, redirectUri(req, rt.env.google?.appUrl)), [flowCookie(sealFlow(flow, rt.secret), rt.env.production)]);
  } catch (err) {
    console.error("[auth] google start failed:", (err as Error).name);
    return redirect("/account?google=failed");
  }
}
