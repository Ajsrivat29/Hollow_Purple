import { MapPin } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";

export function SiteMessage({ title, description, children }: {
  title: string; description: string; children?: ReactNode;
}) {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto grid min-h-[60vh] w-full max-w-4xl place-items-center px-4 py-10 sm:px-6">
        <section aria-labelledby="site-message-title" className="local-hero w-full rounded-[24px] border border-line bg-surface px-5 py-10 text-center shadow-soft sm:px-12 sm:py-16">
          <span className="mx-auto inline-flex size-12 items-center justify-center rounded-xl bg-accent-soft text-clay">
            <MapPin className="size-6" aria-hidden="true" />
          </span>
          <h1 id="site-message-title" className="mt-5 font-display text-3xl leading-tight font-semibold tracking-tight sm:text-5xl">{title}</h1>
          <p className="mx-auto mt-3 max-w-md leading-relaxed text-muted">{description}</p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            {children}
            <Link href="/" className="inline-flex min-h-11 items-center rounded-full border border-line bg-surface px-5 text-sm font-semibold transition-colors hover:border-accent hover:bg-accent-soft">
              Back to the directory
            </Link>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
