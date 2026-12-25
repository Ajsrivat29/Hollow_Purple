import type { Metadata } from "next";
import { Suspense } from "react";

import { OptOutForm } from "@/components/builder/OptOutForm";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { slugSchema } from "@/lib/sites/schemas";

export const metadata: Metadata = { title: "Remove a draft page — Essex Local", robots: { index: false, follow: false } };

async function Body({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!slugSchema.safeParse(slug).success) return <p>That link isn’t valid.</p>;
  return (
    <section className="local-hero rounded-[24px] border border-line bg-surface p-6 sm:p-8">
      <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">Remove this draft page?</h1>
      <p className="mt-3 max-w-xl text-[16px] leading-relaxed text-muted">
        This page was made for a local business that hasn’t reviewed it. If you’d rather it weren’t shown, remove it here. The owner can still make their own page later.
      </p>
      <div className="mt-6">
        <OptOutForm slug={slug} />
      </div>
    </section>
  );
}

export default function OptOutPage({ params }: PageProps<"/b/[slug]/opt-out">) {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto min-h-[60vh] w-full max-w-[720px] px-4 py-12 sm:px-6">
        <Suspense fallback={<div className="h-32 animate-shimmer rounded-[22px] bg-surface-2" aria-hidden="true" />}>
          <Body params={params} />
        </Suspense>
      </main>
      <SiteFooter />
    </>
  );
}
