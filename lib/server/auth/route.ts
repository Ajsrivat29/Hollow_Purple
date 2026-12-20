/** What the addresses Google sends people back to share: the redirect URI, and answering with a redirect. */
import { CALLBACK_PATH } from "./google.ts";

/**
 * Where Google sends people back to. APP_URL when set; otherwise the address
 * this request came to, which Google accepts only if it was registered.
 */
export function redirectUri(req: Request, appUrl: string | undefined, path: string = CALLBACK_PATH): string {
  if (appUrl) return `${appUrl}${path}`;
  const url = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? url.host;
  const protocol = req.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  return `${protocol}://${host}${path}`;
}

/**
 * Where to send someone who started signing in on another address this app
 * answers on (a Vercel preview or alias), or null. Google sends people back to
 * APP_URL, and the cookie that remembers the attempt only reaches the address
 * that set it. `moved` stops a second hop if a proxy hides the real address.
 */
export function homeStart(req: Request, appUrl: string | undefined, path: string): string | null {
  if (!appUrl || new URL(req.url).searchParams.has("moved")) return null;
  const here = new URL(redirectUri(req, undefined, path)).host;
  return here === new URL(appUrl).host ? null : `${appUrl}${path}?moved=1`;
}

export function redirect(location: string, cookies: string[] = []): Response {
  const headers = new Headers({ Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers });
}
