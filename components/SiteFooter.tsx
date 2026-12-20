import Link from "next/link";

import { Wordmark } from "@/components/SiteHeader";
import { TOWNS } from "@/config/towns";

export function SiteFooter() {
  return (
    <footer id="about" className="site-footer border-t border-line bg-surface-2/60">
      <div className="mx-auto grid max-w-[1440px] gap-8 px-4 py-10 sm:px-6 md:grid-cols-[1.15fr_1fr_0.85fr] lg:px-8 lg:py-12">
        <div className="max-w-sm">
          <Wordmark />
          <p className="mt-4 text-sm leading-relaxed text-muted">
            A directory of independent businesses across Essex County, New Jersey.
          </p>
          <p className="mt-3 text-sm">
            <Link href="/account" className="font-medium underline decoration-line-strong underline-offset-2 hover:text-accent">
              Business owner? Sign in to your account
            </Link>
          </p>
          <p className="mt-2 text-sm">
            <Link href="/privacy" className="font-medium underline decoration-line-strong underline-offset-2 hover:text-accent">
              Privacy
            </Link>
          </p>
        </div>
        <div>
          <h2 className="text-[13px] font-semibold tracking-wide text-muted uppercase">About the data</h2>
          <ul className="mt-3 space-y-2 text-sm leading-relaxed text-muted">
            <li>
              Directory listings come from{" "}
              <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="underline">
                © OpenStreetMap contributors
              </a>
              {" "}and published business details.
            </li>
            <li>Offers come from business websites or from owners who post them. Check the business’s website for current hours and terms.</li>
          </ul>
        </div>
        <div>
          <h2 className="text-[13px] font-semibold tracking-wide text-muted uppercase">Towns</h2>
          <ul className="mt-3 grid gap-x-4 gap-y-2 text-sm text-muted sm:grid-cols-2">
            {TOWNS.map((town) => (
              <li key={town.id}>
                {/* A full navigation initializes the directory with this town's filters. */}
                <a
                  href={town.id === "essex" ? "/#results" : `/?town=${town.id}#results`}
                  className="rounded-sm underline decoration-transparent underline-offset-4 transition-colors hover:text-fg hover:decoration-current"
                >
                  {town.label}
                </a>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="border-t border-line">
        <p className="mx-auto max-w-[1440px] px-4 py-5 text-xs text-muted sm:px-6 lg:px-8">
          Essex Local is an independent project and isn’t affiliated with any listed business.
        </p>
      </div>
    </footer>
  );
}
