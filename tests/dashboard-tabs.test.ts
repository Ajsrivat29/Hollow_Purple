import { describe, expect, it } from "vitest";

import { landingFor, OWNER_DASHBOARD } from "@/lib/account/landing";
import { DASHBOARD_PATH, DATA_PATH, MESSAGE_SOURCES_PATH, tabForKey, tabFromPathname, tabHref, TABS, VOICE_PATH } from "@/lib/dashboard/tabs";

describe("dashboard tab routing", () => {
  it("has the seven tabs in order, each at its own address under /dashboard", () => {
    expect(TABS.map((t) => t.label)).toEqual(["Overview", "Analytics", "Customers", "Promotions", "AI Tools", "Website", "Settings"]);
    expect(TABS.map((t) => t.href)).toEqual([
      "/dashboard",
      "/dashboard/analytics",
      "/dashboard/customers",
      "/dashboard/promotions",
      "/dashboard/ai-tools",
      "/dashboard/website",
      "/dashboard/settings",
    ]);
    expect(new Set(TABS.map((t) => t.id)).size).toBe(TABS.length);
  });

  it("reads the open tab from the address, so a reload keeps it", () => {
    for (const tab of TABS) {
      expect(tabFromPathname(tab.href)).toBe(tab.id);
      expect(tabFromPathname(`${tab.href}/`)).toBe(tab.id);
      expect(tabHref(tab.id)).toBe(tab.href);
    }
  });

  it("keeps a page inside a tab on that tab", () => {
    expect(tabFromPathname(VOICE_PATH)).toBe("ai-tools");
    for (const path of [DATA_PATH, MESSAGE_SOURCES_PATH]) expect(tabFromPathname(path.split("#")[0])).toBe("settings");
  });

  it("doesn't mistake other addresses for a tab", () => {
    for (const path of ["/", "/account", "/dashboards", "/dashboard/analytics-old", "/dashboard/nothing", "/b/dashboard"]) {
      expect(tabFromPathname(path), path).toBeNull();
    }
  });

  it("moves with the arrow keys, wrapping at both ends, and jumps with Home and End", () => {
    const last = TABS.length - 1;
    expect(tabForKey("ArrowRight", 0)).toBe(1);
    expect(tabForKey("ArrowRight", last)).toBe(0);
    expect(tabForKey("ArrowLeft", 0)).toBe(last);
    expect(tabForKey("ArrowLeft", 3)).toBe(2);
    expect(tabForKey("Home", 4)).toBe(0);
    expect(tabForKey("End", 0)).toBe(last);
    for (const key of ["ArrowUp", "ArrowDown", "Enter", "Tab", "a"]) expect(tabForKey(key, 2), key).toBeNull();
  });

  it("sends an owner with a business open to the Overview tab", () => {
    expect(OWNER_DASHBOARD).toBe(DASHBOARD_PATH);
    expect(landingFor({ role: "owner", businesses: [{} as never], confirmByCode: false })).toBe(DASHBOARD_PATH);
  });
});
