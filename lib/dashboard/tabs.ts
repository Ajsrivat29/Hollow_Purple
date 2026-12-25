/**
 * Where the owner dashboard's main pages live. The address decides which page is
 * open, so a reload and the back button keep it. No React here, so tests can
 * check the addresses on their own.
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

/** Places inside pages that other pages send people to. */
export const INBOX_PATH = "/dashboard/inbox";
/** Website Studio and the business tools inside the dashboard. The public /build and /business-tools pages stay as they were. */
export const STUDIO_PATH = "/dashboard/website/studio";
export const BUSINESS_TOOLS_PATH = "/dashboard/ai-tools/business-tools";
/** Sent when Amicable saves a note, so an open Voice Inbox reads it in. */
export const VOICE_NOTE_EVENT = "essex:voice-note";
export const VOICE_PATH = "/dashboard/ai-tools/voice";
/** The full "What customers keep saying" view, under Customers. */
export const THEMES_PATH = "/dashboard/customers/themes";
export const DATA_PATH = "/dashboard/settings#your-data";
export const MESSAGE_SOURCES_PATH = "/dashboard/settings#message-sources";
