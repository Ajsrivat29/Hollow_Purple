/**
 * The business screens came from Amicable, where they live under /app. Here they
 * live under /dashboard. The screens keep their own addresses, and this is the
 * one place the two are translated. No React, so tests can check it.
 */
const PREFIX = { app: "/app", browser: "/dashboard" } as const;

/** Pages whose name in the address bar differs from the screen's own. */
const RENAMED: readonly (readonly [app: string, browser: string])[] = [
  ["/app/tools", "/dashboard/ai-tools"],
  ["/app/insights", "/dashboard/analytics"],
];

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/** A screen's address as the browser shows it. Anything outside /app is left alone. */
export function toBrowser(path: string): string {
  const [, pathname, rest] = /^([^?#]*)(.*)$/.exec(path)!;
  if (!under(pathname, PREFIX.app)) return path;
  // Their Overview is part of the dashboard's first page now.
  if (under(pathname, "/app/overview")) return PREFIX.browser + rest;
  const renamed = RENAMED.find(([app]) => pathname === app);
  return (renamed ? renamed[1] : PREFIX.browser + pathname.slice(PREFIX.app.length)) + rest;
}

/** A browser address as the screens know it. Anything outside /dashboard is left alone. */
export function toApp(pathname: string): string {
  if (!under(pathname, PREFIX.browser)) return pathname;
  const renamed = RENAMED.find(([, browser]) => pathname === browser);
  return renamed ? renamed[0] : PREFIX.app + pathname.slice(PREFIX.browser.length);
}
