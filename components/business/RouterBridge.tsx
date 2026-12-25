"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, type ReactNode } from "react";
import { createPath, NavigationType, Router, type Navigator, type To } from "react-router-dom";

/**
 * Lets Amicable's screens, written for React Router, run on Next.js: Next keeps
 * the address bar and the history, and React Router reads and changes it through
 * here. `toBrowser` and `toScreen` translate between their addresses and ours.
 */
export function RouterBridge({
  children,
  toBrowser = (path) => path,
  toScreen = (path) => path,
}: {
  children: ReactNode;
  toBrowser?: (path: string) => string;
  toScreen?: (pathname: string) => string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams().toString();

  const navigator = useMemo<Navigator>(() => {
    const href = (to: To) => toBrowser(typeof to === "string" ? to : createPath(to));
    // A change to the query alone stays where it is on the page.
    const options = (next: string) => ({ scroll: next.split("?")[0] !== window.location.pathname });
    return {
      createHref: href,
      encodeLocation: (to) => new URL(typeof to === "string" ? to : createPath(to), "http://screen"),
      go: (delta) => window.history.go(delta),
      push: (to) => router.push(href(to), options(href(to))),
      replace: (to) => router.replace(href(to), options(href(to))),
    };
  }, [router, toBrowser]);

  const screen = toScreen(pathname);
  const location = useMemo(
    () => ({
      pathname: screen,
      search: search ? `?${search}` : "",
      hash: typeof window === "undefined" ? "" : window.location.hash,
      state: null,
      key: `${screen}?${search}`,
    }),
    [screen, search],
  );

  return (
    <Router location={location} navigator={navigator} navigationType={NavigationType.Push}>
      {children}
    </Router>
  );
}
