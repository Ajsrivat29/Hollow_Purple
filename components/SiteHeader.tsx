import Link from "next/link";
import type { ReactNode } from "react";

import { HeaderAccount } from "@/components/HeaderAccount";
import { cn } from "@/components/ui";

export function Wordmark({ compact = false }: { compact?: boolean }) {
  return (
    // The homepage reads its URL filters on entry. A regular navigation also resets them from within the directory.
    // eslint-disable-next-line @next/next/no-html-link-for-pages
    <a href="/" className="flex shrink-0 items-center gap-2 rounded-lg" aria-label="Essex Local home">
      <svg viewBox="0 0 64 64" className="size-7 shrink-0" aria-hidden="true">
        <rect width="64" height="64" rx="15" className="fill-accent" />
        <path
          d="M32 13c-8.3 0-15 6.5-15 14.6C17 38.5 32 51 32 51s15-12.5 15-23.4C47 19.5 40.3 13 32 13z"
          className="fill-accent-fg"
        />
        <circle cx="32" cy="27.5" r="5.5" className="fill-accent" />
      </svg>
      <span className={cn("font-display text-[22px] leading-none font-semibold tracking-[-0.045em] whitespace-nowrap text-fg max-sm:group-has-data-signed-in/header:hidden", compact && "hidden sm:inline")}>Essex Local</span>
    </a>
  );
}

/** Frosted, sticky header. `search` is shown once the hero search scrolls away. */
export function SiteHeader({ search, showSearch = false, action }: { search?: ReactNode; showSearch?: boolean; action?: ReactNode }) {
  return (
    <header className="group/header glass sticky top-0 z-40 border-b border-line">
      {/* On phones a signed-in name needs the room, so the wordmark shrinks to its pin. */}
      <div className="mx-auto flex h-14 max-w-[1440px] items-center gap-2 px-4 sm:gap-4 sm:px-6 lg:px-8">
        <Wordmark compact={showSearch} />
        <div
          className={cn(
            "mx-auto w-full max-w-md min-w-0 transition-all duration-300 ease-out",
            showSearch ? "translate-y-0 opacity-100" : "pointer-events-none -translate-y-1 opacity-0",
          )}
          aria-hidden={!showSearch}
          inert={!showSearch}
        >
          {search}
        </div>
        <nav aria-label="Site" className="hidden shrink-0 items-center gap-5 text-[13px] font-medium text-muted md:flex">
          <Link href={search ? "#results" : "/#results"} className="transition-colors hover:text-fg">
            Directory
          </Link>
          <Link href="#about" className="transition-colors hover:text-fg">
            About
          </Link>
        </nav>
        {action}
        <HeaderAccount />
      </div>
    </header>
  );
}
