/**
 * The owner dashboard's tabs and where each one lives. The address decides which
 * tab is open, so a reload and the back button keep it. No React here, so tests
 * can check the routing on its own.
 */
export const DASHBOARD_PATH = "/dashboard";

export const TABS = [
  { id: "overview", label: "Overview", href: "/dashboard" },
  { id: "analytics", label: "Analytics", href: "/dashboard/analytics" },
  { id: "customers", label: "Customers", href: "/dashboard/customers" },
  { id: "promotions", label: "Promotions", href: "/dashboard/promotions" },
  { id: "ai-tools", label: "AI Tools", href: "/dashboard/ai-tools" },
  { id: "website", label: "Website", href: "/dashboard/website" },
  { id: "settings", label: "Settings", href: "/dashboard/settings" },
] as const;

export type TabId = (typeof TABS)[number]["id"];

export const tabHref = (id: TabId): string => TABS.find((t) => t.id === id)!.href;

/** The tab an address belongs to, including pages inside a tab. Null for anywhere else. */
export function tabFromPathname(pathname: string): TabId | null {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === DASHBOARD_PATH) return "overview";
  const tab = TABS.find((t) => t.href !== DASHBOARD_PATH && (path === t.href || path.startsWith(`${t.href}/`)));
  return tab?.id ?? null;
}

/** Where a key moves to from the tab at `index`, or null when the tab row doesn't use that key. Arrows wrap round. */
export function tabForKey(key: string, index: number): number | null {
  const count = TABS.length;
  if (key === "ArrowRight") return (index + 1) % count;
  if (key === "ArrowLeft") return (index - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

/** Places inside tabs that other tabs send people to. */
export const VOICE_PATH = "/dashboard/ai-tools/voice";
/** The full "What customers keep saying" view, under Customers. */
export const THEMES_PATH = "/dashboard/customers/themes";
export const DATA_PATH = "/dashboard/settings#your-data";
export const MESSAGE_SOURCES_PATH = "/dashboard/settings#message-sources";
