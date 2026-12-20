"use client";

import { BriefcaseBusiness } from "lucide-react";
import Link from "next/link";
import { useSyncExternalStore } from "react";

import { accountApi } from "@/components/account/api";
import { AUTH_CHANGED } from "@/lib/account/events";

/**
 * "Business tools" (find a partner, draft a joint promotion) on the listings,
 * for a signed-in owner only. A visitor and a user who owns nothing see nothing.
 * The link always opens the owner's own business: the page and its API check
 * the session again, so this only decides whether to show the way in.
 */
type Tools = { href: string } | null;

let current: Tools = null;
let started = false;
const listeners = new Set<() => void>();

async function refresh() {
  try {
    const who = await accountApi.me();
    if (who.user?.role !== "owner") {
      current = null;
    } else {
      // Only an owner is asked for their business, so a shopper's browser never calls the owner route.
      const { account } = await accountApi.session().catch(() => ({ account: null }));
      const chosen = account?.businesses[0]?.businessId;
      current = { href: chosen ? `/business-tools/${encodeURIComponent(chosen)}` : "/dashboard/ai-tools" };
    }
  } catch {
    current = null;
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!started) {
    started = true;
    void refresh();
    window.addEventListener(AUTH_CHANGED, () => void refresh());
  }
  return () => void listeners.delete(listener);
}

export function OwnerToolsLink({ className, name, icon = false }: { className: string; name: string; icon?: boolean }) {
  const tools = useSyncExternalStore(subscribe, () => current, () => null);
  if (!tools) return null;
  return (
    <Link href={tools.href} prefetch={false} className={className} aria-label={`Business tools, from the listing of ${name}`}>
      {icon && <BriefcaseBusiness className="size-3.5" aria-hidden="true" />}
      Business tools
    </Link>
  );
}
