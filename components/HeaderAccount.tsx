"use client";

import { LogOut, UserRound } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { accountApi } from "@/components/account/api";
import { GoogleOneTap } from "@/components/GoogleOneTap";
import { cn, Spinner } from "@/components/ui";
import type { WhoAmI } from "@/lib/account/api";
import { AUTH_CHANGED } from "@/lib/account/events";
import { OWNER_DASHBOARD } from "@/lib/account/landing";

const pill =
  "flex h-9 min-w-9 shrink-0 items-center justify-center gap-1.5 rounded-full border border-line bg-surface px-2.5 text-[13px] font-medium transition-colors hover:border-line-strong hover:bg-surface-2 sm:px-3.5";

const ROLES = { owner: "Owner", user: "User" } as const;

/**
 * The right end of the header: "Sign in", or who is signed in, their role, and
 * sign out. On the dashboard (`dashboard`), where someone is nearly always signed
 * in, the space is held until that is known rather than offering "Sign in".
 */
export function HeaderAccount({ dashboard = false }: { dashboard?: boolean }) {
  const [user, setUser] = useState<WhoAmI["user"]>(null);
  const [known, setKnown] = useState(false);
  const [leaving, setLeaving] = useState(false);
  /** Known to be signed out, with Google sign-in set up. */
  const [offerGoogle, setOfferGoogle] = useState(false);

  useEffect(() => {
    let ctrl = new AbortController();
    const load = () => {
      ctrl.abort();
      ctrl = new AbortController();
      accountApi.me(ctrl.signal).then(
        (me) => {
          setUser(me.user);
          setKnown(true);
          setOfferGoogle(me.google && !me.user);
        },
        (err: Error) => {
          // Unknown for now: the sign-in link still works.
          if (err.name !== "AbortError") setKnown(true);
        },
      );
    };
    load();
    window.addEventListener(AUTH_CHANGED, load);
    return () => {
      window.removeEventListener(AUTH_CHANGED, load);
      ctrl.abort();
    };
  }, []);

  async function signOut() {
    setLeaving(true);
    try {
      await accountApi.logout();
      // A full load, so nothing from the signed-in pages stays in the browser.
      window.location.replace("/");
    } catch {
      setLeaving(false);
    }
  }

  // `data-signed-in` already, so the wordmark makes its room on a phone before the name arrives.
  if (dashboard && !known) return <span className="h-9 w-full animate-pulse rounded-full bg-surface-2" aria-hidden="true" data-signed-in />;

  if (!user) {
    // Shown at every width; on phones only the icon, with the text kept for screen readers.
    return (
      <>
        <Link href="/account" className={pill}>
          <UserRound className="size-4" aria-hidden="true" />
          <span className="sr-only sm:not-sr-only">Sign in</span>
        </Link>
        {offerGoogle && <GoogleOneTap />}
      </>
    );
  }

  return (
    <div className="flex shrink-0 items-center gap-1.5" data-signed-in>
      <Link href={user.role === "owner" ? OWNER_DASHBOARD : "/account"} className={pill}>
        <UserRound className="hidden size-4 sm:block" aria-hidden="true" />
        <span className="flex min-w-0 flex-col text-left leading-tight">
          <span className={cn("max-w-[6rem] truncate text-[12px]", dashboard ? "sm:max-w-[8.5rem]" : "sm:max-w-[12rem]")}>{user.name}</span>
          <span className="text-[11px] font-normal text-muted">{ROLES[user.role]}</span>
        </span>
      </Link>
      <button type="button" className={pill} onClick={() => void signOut()} disabled={leaving} aria-label="Sign out">
        {leaving ? <Spinner /> : <LogOut className="size-4" aria-hidden="true" />}
      </button>
    </div>
  );
}
