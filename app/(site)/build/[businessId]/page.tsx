import type { Metadata } from "next";
import { Suspense } from "react";

import { BuildWizard } from "@/components/builder/BuildWizard";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { businessIdSchema } from "@/lib/sites/schemas";

export const metadata: Metadata = {
  title: "Website Studio — Essex Local",
  description: "One-page websites for Essex County businesses.",
  robots: { index: false, follow: false },
};

async function Wizard({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  if (!businessIdSchema.safeParse(businessId).success) {
    return (
      <p role="alert" className="rounded-2xl border border-line bg-surface p-5 text-[15px]">
        That link isn’t valid. Go back to the directory and choose “Get a free website” from your listing.
      </p>
    );
  }
  return <BuildWizard businessId={businessId} />;
}

export default function BuildPage({ params }: PageProps<"/build/[businessId]">) {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto min-h-[70vh] w-full max-w-[1440px] px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
        {/* params are runtime data under Cache Components, so they are read inside Suspense. */}
        <Suspense fallback={<div className="h-64 animate-shimmer rounded-[22px] bg-surface-2" aria-hidden="true" />}>
          <Wizard params={params} />
        </Suspense>
      </main>
      <SiteFooter />
    </>
  );
}
