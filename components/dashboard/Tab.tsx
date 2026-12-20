"use client";

import type { ReactNode } from "react";

import type { TabId } from "@/lib/dashboard/tabs";
import { TabSkeleton } from "./parts";
import { useStoreReady } from "./store";

/**
 * A tab's page: its shape in grey until the dashboard knows whose business to
 * show. Every page renders at once this way, which Next.js checks for when it
 * judges whether moving between tabs is instant.
 */
export function Tab({ id, children }: { id: TabId; children: ReactNode }) {
  return useStoreReady() ? children : <TabSkeleton tab={id} />;
}
