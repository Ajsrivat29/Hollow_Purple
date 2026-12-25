/**
 * App-wide HTTP security headers for Next.js routes and pages.
 *
 * Published shop pages (/b/:slug, /b/:slug/contact) and uploaded assets
 * (/b/assets/...) keep their own stricter header sets in lib/server/sites/page-headers.ts.
 * OAuth redirects (/api/auth/google/start, /api/auth/google/callback, /api/radar/gmail/callback) keep
 * their stricter `Referrer-Policy: no-referrer`.
 */

export interface HeaderEntry {
  key: string;
  value: string;
}

export interface HeaderRule {
  source: string;
  headers: HeaderEntry[];
}

export interface SecurityHeaderOptions {
  production: boolean;
  googleOidcBaseUrl?: string;
}

const LOCAL_OIDC = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

function localOidcOrigin(options: SecurityHeaderOptions): string | null {
  if (options.production || !options.googleOidcBaseUrl) return null;
  try {
    const origin = new URL(options.googleOidcBaseUrl).origin;
    return LOCAL_OIDC.test(origin) ? origin : null;
  } catch {
    return null;
  }
}

export function buildAppCsp(options: SecurityHeaderOptions): string {
  const localOidc = localOidcOrigin(options);
  const extra = localOidc ? ` ${localOidc}` : "";
  const directives = [
    "default-src 'self'",
    // Next.js App Router with cacheComponents/partialPrefetching emits inline bootstrap scripts.
    // Dev mode also requires 'unsafe-eval' for React stack reconstruction.
    `script-src 'self' 'unsafe-inline'${options.production ? "" : " 'unsafe-eval'"} https://accounts.google.com/gsi/client https://maps.googleapis.com https://maps.gstatic.com${extra}`,
    "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style https://fonts.googleapis.com",
    // Verified business photos/logos come from arbitrary public HTTPS business websites.
    `img-src 'self' data: blob: https:${extra}`,
    "font-src 'self' data: https://fonts.gstatic.com",
    // Amicable plays generated speech and recorded voice samples from in-page blob: URLs.
    "media-src 'self' blob:",
    `connect-src 'self' https://accounts.google.com/gsi/ https://tiles.openfreemap.org https://maps.googleapis.com https://maps.gstatic.com${extra}`,
    `frame-src 'self' https://accounts.google.com/gsi/${extra}`,
    "worker-src 'self' blob:",
    "child-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    `form-action 'self' https://accounts.google.com${extra}`,
    "frame-ancestors 'none'",
    ...(options.production ? ["upgrade-insecure-requests"] : []),
  ];
  return directives.join("; ");
}

/** Source matching every route except those that already set a stricter CSP/frame policy. */
export const APP_SECURITY_SOURCE = "/((?!b/assets(?:/|$)|b/[^/]+(?:/contact)?$).*)";

/** Same as above, also preserving `Referrer-Policy: no-referrer` on OAuth redirects. */
export const APP_REFERRER_SOURCE =
  "/((?!b/assets(?:/|$)|b/[^/]+(?:/contact)?$|api/auth/google/(?:start|callback)$|api/radar/gmail/callback$).*)";

export function securityHeaderRules(options: SecurityHeaderOptions): HeaderRule[] {
  const base: HeaderEntry[] = [
    { key: "Content-Security-Policy", value: buildAppCsp(options) },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    // Directory "near me" uses geolocation; Voice Inbox uses browser SpeechRecognition (microphone).
    { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=(self), payment=(), usb=()" },
    // Required for Google Identity Services popups / One Tap FedCM compatibility.
    { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  ];

  return [
    { source: APP_SECURITY_SOURCE, headers: base },
    {
      source: APP_REFERRER_SOURCE,
      headers: [{ key: "Referrer-Policy", value: "strict-origin-when-cross-origin" }],
    },
    ...(options.production
      ? [{ source: "/:path*", headers: [{ key: "Strict-Transport-Security", value: "max-age=31536000" }] }]
      : []),
  ];
}
