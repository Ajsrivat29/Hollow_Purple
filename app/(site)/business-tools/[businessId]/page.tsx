import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { Suspense } from "react";

import { BusinessToolkit } from "@/components/BusinessToolkit";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { directoryBusinessId } from "@/lib/business-tools";
import { ACCOUNT_COOKIE } from "@/lib/server/account/session";
import { getLocalDataset } from "@/lib/server/places/osm";
import { getRuntime } from "@/lib/server/sites/runtime";

export const metadata: Metadata = { title: "Business tools — Essex Local", robots: { index: false, follow: false } };

async function Tools({ params }: Pick<PageProps<"/business-tools/[businessId]">, "params">) {
  const { businessId } = await params;
  // Owners only. Not signed in, a user who owns nothing, and another shop's owner all see the same note,
  // so it never says whether the business exists. The tools' own API checks again on every request.
  const token = (await cookies()).get(ACCOUNT_COOKIE)?.value;
  if (!(await getRuntime().toolsDoor.owns(token, businessId))) {
    return (
      <section role="alert" className="rounded-2xl border border-line bg-surface p-6">
        <h1 className="font-display text-2xl font-semibold">Business tools are for business owners</h1>
        <p className="mt-2 text-muted">Sign in as the verified owner of this business to use them. Shoppers don’t need an account to browse the directory.</p>
        <Link href="/account" className="mt-4 inline-block text-sm font-semibold text-accent underline-offset-4 hover:underline">Sign in or claim your business</Link>
      </section>
    );
  }
  const dataset = directoryBusinessId.safeParse(businessId).success ? await getLocalDataset() : null;
  const business = dataset?.byId.get(businessId);
  if (!business || business.isChain) {
    return <p role="alert" className="rounded-2xl border border-line bg-surface p-5">Business tools aren’t available for this listing. They work for independent businesses from the Essex directory.</p>;
  }
  return <BusinessToolkit business={{ id: business.id, name: business.name, address: business.fullAddress }} />;
}

export default function BusinessToolsPage({ params }: PageProps<"/business-tools/[businessId]">) {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto min-h-[70vh] w-full max-w-[1040px] px-4 py-8 sm:px-6 sm:py-12">
        <Link href="/" className="mb-6 inline-block text-sm font-medium text-accent underline-offset-4 hover:underline">← Back to directory</Link>
        <Suspense fallback={<p role="status" className="py-12 text-muted">Loading business tools…</p>}>
          <Tools params={params} />
        </Suspense>
      </main>
      <SiteFooter />
    </>
  );
}
