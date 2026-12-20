import { verifyConfirmSchema } from "@/lib/sites/api";
import { ACCOUNT_COOKIE, accountCookie } from "@/lib/server/account/session";
import { assertSameOrigin, readJson, toResponse } from "@/lib/server/sites/http";
import { normalizeContact } from "@/lib/server/sites/otp";
import { callerFrom, getRuntime, sessionCookie } from "@/lib/server/sites/runtime";
import { readCookie } from "@/lib/server/sites/session";

/**
 * POST /api/sites/verify/confirm — check the code; on success the browser is
 * signed in as this business's owner, with a server session it can sign out of.
 */
export async function POST(req: Request) {
  // Outside the try: at build time Next throws here to mark the route dynamic, and that must not be caught.
  const previous = readCookie(req.headers.get("cookie"), ACCOUNT_COOKIE);
  try {
    assertSameOrigin(req);
    const rt = getRuntime();
    const input = await readJson(req, verifyConfirmSchema);
    const caller = await callerFrom(req, rt);
    const { session, site } = await rt.service.confirmCode(caller, input);
    const headers = new Headers({ "Cache-Control": "no-store" });
    headers.append("Set-Cookie", sessionCookie(session, rt));
    const contact = normalizeContact(input.contact);
    if (contact.channel === "email") {
      const { token } = await rt.account.startClaimSession(caller, { email: contact.value, businessId: input.businessId }, previous);
      headers.append("Set-Cookie", accountCookie(token, rt.env.production));
    }
    return Response.json({ ok: true, site }, { headers });
  } catch (err) {
    return toResponse(err);
  }
}
