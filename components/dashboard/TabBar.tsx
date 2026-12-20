"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, type KeyboardEvent } from "react";

import { cn } from "@/components/ui";
import { tabForKey, TABS, type TabId } from "@/lib/dashboard/tabs";

export const PANEL_ID = "dashboard-panel";
export const tabElementId = (id: TabId) => `dashboard-tab-${id}`;

const tabStyle =
  "inline-flex h-10 shrink-0 snap-start items-center rounded-full px-3.5 sm:max-lg:px-3 text-[15px] font-medium whitespace-nowrap transition-colors " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/**
 * The dashboard's tabs, in one row with the site's own links. On a narrow screen
 * the row scrolls sideways and never wraps. Arrows, Home and End move between
 * tabs; the open one is the only tab stop.
 */
export function TabBar({ active, tabs }: { active: TabId; tabs: boolean }) {
  const router = useRouter();
  const strip = useRef<HTMLDivElement>(null);

  // Where the row scrolls, keep the open tab in sight without moving the page.
  useEffect(() => {
    const box = strip.current;
    const tab = document.getElementById(tabElementId(active));
    if (!box || !tab) return;
    const left = tab.offsetLeft;
    if (left < box.scrollLeft || left + tab.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollLeft = left - 16;
  }, [active, tabs]);

  function keys(e: KeyboardEvent<HTMLAnchorElement>, index: number) {
    // A tab that happens to be a link should still open on Space.
    if (e.key === " ") {
      e.preventDefault();
      return e.currentTarget.click();
    }
    const next = tabForKey(e.key, index);
    if (next === null) return;
    e.preventDefault();
    document.getElementById(tabElementId(TABS[next].id))?.focus();
    router.push(TABS[next].href);
  }

  return (
    <div ref={strip} className="no-scrollbar relative flex min-w-0 snap-x snap-mandatory scroll-px-4 items-center gap-3 overflow-x-auto px-4 py-1.5 min-[82.5rem]:px-1" data-testid="tab-strip">
      {tabs && (
        <div role="tablist" aria-label="Dashboard sections" className="flex shrink-0 items-center gap-1">
          {TABS.map((tab, index) => {
            const selected = tab.id === active;
            return (
              <Link
                key={tab.id}
                id={tabElementId(tab.id)}
                href={tab.href}
                role="tab"
                aria-selected={selected}
                aria-controls={selected ? PANEL_ID : undefined}
                tabIndex={selected ? 0 : -1}
                onKeyDown={(e) => keys(e, index)}
                className={cn(tabStyle, selected ? "bg-fg text-bg shadow-soft" : "text-muted hover:bg-surface-2 hover:text-fg")}
              >
                {tab.label}
              </Link>
            );
          })}
        </div>
      )}
      <nav aria-label="Site" className="ml-auto flex shrink-0 snap-start items-center gap-4 border-l border-line pl-4 text-[13px] text-muted sm:max-lg:gap-3 sm:max-lg:pl-3">
        <Link href="/#results" className="inline-flex h-10 items-center rounded-md transition-colors hover:text-fg">
          Directory
        </Link>
        <Link href="/#about" className="inline-flex h-10 items-center rounded-md transition-colors hover:text-fg">
          About
        </Link>
      </nav>
    </div>
  );
}
