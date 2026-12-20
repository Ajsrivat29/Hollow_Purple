"use client";

import { Store as StoreIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { accountApi, describeError, signedOut } from "@/components/account/api";
import { Card, Notice, primaryButton } from "@/components/builder/fields";
import { HeaderAccount } from "@/components/HeaderAccount";
import { Wordmark } from "@/components/SiteHeader";
import { cn, SelectPill, Spinner } from "@/components/ui";
import type { AccountView } from "@/lib/account/api";
import { announceAuth } from "@/lib/account/events";
import { tabFromPathname, type TabId } from "@/lib/dashboard/tabs";
import { LoadError } from "./parts";
import { DashboardStore } from "./store";
import { PANEL_ID, TabBar, tabElementId } from "./TabBar";

type Session = { state: "loading" } | { state: "ready"; account: AccountView } | { state: "out" } | { state: "failed"; message: string };

/** Who is signed in, asked again on every tab change and whenever the page is looked at again. */
function useSession(pathname: string) {
  const [session, setSession] = useState<Session>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const pending = useRef<AbortController | null>(null);
  /** Whose session was last seen: an email, null for nobody, undefined before the first answer. */
  const who = useRef<string | null | undefined>(undefined);

  const recheck = useCallback(() => setAttempt((a) => a + 1), []);
  const onSignedOut = useCallback(() => {
    pending.current?.abort();
    who.current = null;
    setSession({ state: "out" });
    announceAuth();
  }, []);
  /** A change that answered with the new account is newer than any question still on its way. */
  const setAccount = useCallback((account: AccountView) => {
    pending.current?.abort();
    who.current = account.email;
    setSession({ state: "ready", account });
    announceAuth();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    pending.current = controller;
    /** Signed in or out somewhere else: the header has to hear of it too. */
    const seen = (email: string | null) => {
      const changed = who.current !== undefined && who.current !== email;
      who.current = email;
      if (changed) announceAuth();
    };
    accountApi.session(controller.signal).then(
      ({ account }) => {
        if (controller.signal.aborted) return;
        setSession({ state: "ready", account });
        seen(account.email);
      },
      (err: Error) => {
        if (controller.signal.aborted || err.name === "AbortError") return;
        if (signedOut(err)) {
          setSession({ state: "out" });
          seen(null);
        }
        // A passing failure doesn't take away a dashboard that's already up.
        else setSession((old) => (old.state === "ready" ? old : { state: "failed", message: describeError(err) }));
      },
    );
    return () => controller.abort();
  }, [pathname, attempt]);

  useEffect(() => {
    const looked = () => {
      if (document.visibilityState === "visible") recheck();
    };
    document.addEventListener("visibilitychange", looked);
    return () => document.removeEventListener("visibilitychange", looked);
  }, [recheck]);

  return { session, recheck, onSignedOut, setAccount };
}

function Gate({ title, text, href, action }: { title: string; text: string; href: string; action: string }) {
  return (
    <Card className="mx-auto mt-6 max-w-xl text-center">
      <h1 className="font-display text-3xl leading-tight font-semibold tracking-tight">{title}</h1>
      <p className="mx-auto mt-2 max-w-sm text-[15px] text-muted">{text}</p>
      <Link href={href} className={cn(primaryButton, "mt-4")}>
        {action}
      </Link>
    </Card>
  );
}

/** The business on show, and for an owner of several, the way to another of their own. */
function TitleRow({ account, onAccount, onSignedOut }: { account: AccountView; onAccount: (account: AccountView) => void; onSignedOut: () => void }) {
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const business = account.businesses[0];

  async function switchTo(businessId: string) {
    setSwitching(true);
    setError(null);
    try {
      onAccount((await accountApi.chooseBusiness(businessId)).account);
    } catch (err) {
      if (signedOut(err)) return onSignedOut();
      setError(describeError(err));
    } finally {
      setSwitching(false);
    }
  }

  return (
    <div className="mb-2 flex flex-col gap-2">
      {/* Always one line, so the tab below sits where its loading shapes did. */}
      <div className="flex h-9 items-center gap-3">
        <h1 className="min-w-0 truncate font-display text-[22px] leading-9 font-semibold tracking-tight sm:text-[26px]" title={business.name}>
          {business.name}
        </h1>
        {account.choices.length > 1 && (
          <SelectPill
            label="Business shown"
            icon={<StoreIcon className="size-4" aria-hidden="true" />}
            value={business.businessId}
            disabled={switching}
            onChange={(e) => void switchTo(e.target.value)}
            // On a phone, just the shop sign and the arrow; the list opens as usual.
            className="focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent max-sm:ml-auto max-sm:[&_option]:text-fg max-sm:[&_select]:w-16 max-sm:[&_select]:text-transparent"
          >
            {account.choices.map((choice) => (
              <option key={choice.businessId} value={choice.businessId}>
                {choice.name}
              </option>
            ))}
          </SelectPill>
        )}
        {switching && <Spinner />}
      </div>
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}

function Header({ active, tabs }: { active: TabId; tabs: boolean }) {
  return (
    <header className="group/header glass sticky top-0 z-40 border-b border-line">
      {/* One row from 82.5rem (1320px; in rem, as Tailwind's own breakpoints are, or it sorts before them). Narrower, the tab row takes the full width below, and still never wraps. */}
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center px-0 min-[82.5rem]:h-16 min-[82.5rem]:flex-nowrap min-[82.5rem]:gap-3 min-[82.5rem]:px-8">
        <div className="flex h-13 items-center pl-4 sm:pl-6 min-[82.5rem]:pl-0">
          <Wordmark />
        </div>
        <div className="order-3 w-full min-w-0 border-t border-line min-[82.5rem]:order-none min-[82.5rem]:w-auto min-[82.5rem]:flex-1 min-[82.5rem]:border-0">
          <TabBar active={active} tabs={tabs} />
        </div>
        <div className="ml-auto flex h-13 w-[11.5rem] shrink-0 items-center justify-end pr-4 sm:w-[16.5rem] sm:pr-6 min-[82.5rem]:w-[15rem] min-[82.5rem]:pr-0">
          <HeaderAccount dashboard />
        </div>
      </div>
    </header>
  );
}

function Dashboard({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const active = tabFromPathname(pathname) ?? "overview";
  const { session, recheck, onSignedOut, setAccount } = useSession(pathname);

  const account = session.state === "ready" ? session.account : null;
  const business = account?.role === "owner" ? account.businesses[0] : undefined;
  const gate =
    session.state === "out" ? (
      <Gate title="Sign in to see your numbers" text="Your dashboard is private to each business. Sign in with your business email to see yours." href="/account" action="Owner sign in" />
    ) : account?.role === "user" ? (
      <Gate title="This page isn’t available" text="The dashboard is only for business owners." href="/" action="Browse the directory" />
    ) : account && !business ? (
      <Gate title="Choose a business first" text="Your email is registered to more than one business. Pick one on your account page." href="/account" action="Your account" />
    ) : null;

  return (
    <>
      <Header active={active} tabs={!gate} />
      <main className="mx-auto min-h-[60vh] w-full max-w-[1280px] px-4 py-3 sm:px-6 lg:px-8">
        {gate ?? (
          <>
            {account && business ? (
              <TitleRow account={account} onAccount={setAccount} onSignedOut={onSignedOut} />
            ) : (
              <div aria-hidden="true" className="mb-2 h-9 w-64 animate-pulse rounded-xl bg-surface-2" />
            )}
            <div role="tabpanel" id={PANEL_ID} aria-labelledby={tabElementId(active)}>
              {account && business ? (
                // Keyed by business: nothing of the last one stays when another is shown.
                <DashboardStore key={business.businessId} account={account} setAccount={setAccount} onSignedOut={onSignedOut} recheck={recheck}>
                  {children}
                </DashboardStore>
              ) : session.state === "failed" ? (
                <LoadError title="Your dashboard didn’t load" message={session.message} onRetry={recheck} />
              ) : (
                // Each page shows its own shape until then.
                children
              )}
            </div>
          </>
        )}
      </main>
    </>
  );
}

/**
 * The frame around every dashboard tab.
 *
 * Next.js keeps a page's state while you're elsewhere in the app. Here that would
 * bring back the last visit's numbers even after signing out and in as someone
 * else, so everything is thrown away whenever the dashboard is left.
 */
export function DashboardShell({ children }: { children: ReactNode }) {
  const [visit, setVisit] = useState(0);
  useLayoutEffect(() => () => setVisit((v) => v + 1), []);
  return <Dashboard key={visit}>{children}</Dashboard>;
}
