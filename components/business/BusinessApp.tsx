"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { DashboardStore } from "@/components/dashboard/store";
import { LoadError } from "@/components/dashboard/parts";
import { toApp, toBrowser } from "@/lib/dashboard/paths";
import AppShell from "@/amicable-embedded/src/components/AppShell";
import { Spinner } from "@/amicable-embedded/src/components/ui";
import { SessionProvider, useSession } from "@/amicable-embedded/src/session";
import { RouterBridge } from "./RouterBridge";
import { useOwnerSession } from "./useOwnerSession";

function Gate({ title, text, href, action }: { title: string; text: string; href: string; action: string }) {
  return (
    <main className="center-screen">
      <div className="ui-card" style={{ padding: 28, maxWidth: 460, textAlign: "center" }}>
        <h1>{title}</h1>
        <p className="muted" style={{ margin: "10px 0 18px" }}>
          {text}
        </p>
        <Link href={href} className="b b-primary">
          {action}
        </Link>
        {href !== "/" && (
          <p style={{ marginTop: 14 }}>
            <Link href="/">Back to the directory</Link>
          </p>
        )}
      </div>
    </main>
  );
}

/** Amicable's side of the business on show. */
function Workspace() {
  const { me, loading } = useSession();
  if (loading) return <Spinner label="Opening your workspace…" />;
  // The server lists the business on show first.
  const bid = me?.businesses[0]?.id;
  if (!bid) return <Gate title="This workspace isn’t available" text="We couldn’t open this business. Try again from your account page." href="/account" action="Your account" />;
  return <AppShell bid={bid} />;
}

/**
 * The whole business end: our sign-in decides who and which business, Amicable's
 * shell and screens show it, and our own screens sit among them.
 */
export default function BusinessApp() {
  const pathname = usePathname();
  const { session, recheck, onSignedOut, setAccount } = useOwnerSession(pathname);

  if (session.state === "loading") return <Spinner label="Opening your workspace…" />;
  if (session.state === "failed") {
    return (
      <div className="essex center-screen">
        <LoadError title="Your dashboard didn’t load" message={session.message} onRetry={recheck} />
      </div>
    );
  }
  if (session.state === "out") {
    return <Gate title="Sign in to see your numbers" text="Your dashboard is private to each business. Sign in with your business email to see yours." href="/account" action="Owner sign in" />;
  }
  const { account } = session;
  if (account.role !== "owner") return <Gate title="This page isn’t available" text="The dashboard is only for business owners." href="/" action="Browse the directory" />;
  const business = account.businesses[0];
  if (!business) return <Gate title="Choose a business first" text="Your email is registered to more than one business. Pick one on your account page." href="/account" action="Your account" />;

  return (
    <RouterBridge toBrowser={toBrowser} toScreen={toApp}>
      {/* Keyed by business: nothing of the last one stays when another is shown. */}
      <DashboardStore key={business.businessId} account={account} setAccount={setAccount} onSignedOut={onSignedOut} recheck={recheck}>
        <SessionProvider>
          <Workspace />
        </SessionProvider>
      </DashboardStore>
    </RouterBridge>
  );
}
