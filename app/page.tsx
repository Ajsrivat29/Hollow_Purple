import { Suspense } from "react";

import { Directory } from "@/components/Directory";
import { Hero } from "@/components/Hero";
import { ResultCardSkeleton } from "@/components/ResultCard";
import { SearchBar } from "@/components/SearchBar";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";

/** Static shell shown for the instant before the interactive directory streams in. */
function DirectoryShell() {
  return (
    <>
      <SiteHeader />
      <main>
        <Hero search={<SearchBar value="" />} />
        <div className="directory-filters sticky top-14 z-30 h-[103px] border-y border-line" />
        <div className="directory-results mx-auto grid max-w-[1440px] gap-6 px-4 pt-6 sm:px-6 lg:px-8">
          <div className="flex flex-col gap-3 pt-12">
            {Array.from({ length: 4 }, (_, i) => (
              <ResultCardSkeleton key={i} index={i} />
            ))}
          </div>
          <div className="hidden h-[70vh] rounded-[24px] border border-line bg-surface-2 lg:block" />
        </div>
      </main>
    </>
  );
}

export default function Home() {
  return (
    <>
      {/* useSearchParams needs a Suspense boundary under Cache Components. */}
      <Suspense fallback={<DirectoryShell />}>
        <Directory />
      </Suspense>
      <SiteFooter />
    </>
  );
}
