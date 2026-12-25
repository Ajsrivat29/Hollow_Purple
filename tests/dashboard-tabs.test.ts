import { describe, expect, it } from "vitest";

import { landingFor, OWNER_DASHBOARD } from "@/lib/account/landing";
import { toApp } from "@/lib/dashboard/paths";
import { DASHBOARD_PATH, DATA_PATH, INBOX_PATH, MESSAGE_SOURCES_PATH, tabHref, TABS, THEMES_PATH, VOICE_PATH } from "@/lib/dashboard/tabs";

describe("dashboard pages", () => {
  it("has the seven main pages, each at its own address under /dashboard", () => {
    expect(TABS.map((t) => t.href)).toEqual([
      "/dashboard",
      "/dashboard/analytics",
      "/dashboard/customers",
      "/dashboard/promotions",
      "/dashboard/ai-tools",
      "/dashboard/website",
      "/dashboard/settings",
    ]);
    for (const tab of TABS) expect(tabHref(tab.id)).toBe(tab.href);
  });

  it("sends links only to pages the business screens have", () => {
    for (const path of [INBOX_PATH, THEMES_PATH, VOICE_PATH, DATA_PATH, MESSAGE_SOURCES_PATH]) {
      expect(toApp(path.split("#")[0]), path).toMatch(/^\/app\//);
    }
  });

  it("sends an owner with a business open to the first page", () => {
    expect(OWNER_DASHBOARD).toBe(DASHBOARD_PATH);
    expect(landingFor({ role: "owner", businesses: [{} as never], confirmByCode: false })).toBe(DASHBOARD_PATH);
  });
});
