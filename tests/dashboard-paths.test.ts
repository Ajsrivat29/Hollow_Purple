import { describe, expect, it } from "vitest";

import { toApp, toBrowser } from "@/lib/dashboard/paths";
import { TABS } from "@/lib/dashboard/tabs";

describe("business screen addresses", () => {
  it("shows each screen under /dashboard", () => {
    expect(toBrowser("/app")).toBe("/dashboard");
    expect(toBrowser("/app/kitchen")).toBe("/dashboard/kitchen");
    expect(toBrowser("/app/inbox?c=abc")).toBe("/dashboard/inbox?c=abc");
    expect(toBrowser("/app/tools")).toBe("/dashboard/ai-tools");
    expect(toBrowser("/app/insights")).toBe("/dashboard/analytics");
    expect(toBrowser("/app/overview")).toBe("/dashboard");
  });

  it("reads the address bar back", () => {
    for (const path of ["/app", "/app/tools", "/app/insights", "/app/documents/d1", "/app/customers/themes"]) {
      expect(toApp(toBrowser(path))).toBe(path);
    }
    expect(toApp("/dashboard/ai-tools/voice")).toBe("/app/ai-tools/voice");
  });

  it("keeps every address the dashboard already had", () => {
    for (const { href } of TABS) expect(toBrowser(toApp(href))).toBe(href);
  });

  it("leaves other addresses alone", () => {
    expect(toBrowser("/ask/shop-1a2b3c")).toBe("/ask/shop-1a2b3c");
    expect(toBrowser("/appointments")).toBe("/appointments");
    expect(toApp("/dashboards")).toBe("/dashboards");
  });
});
