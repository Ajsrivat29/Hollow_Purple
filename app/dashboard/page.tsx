import type { Metadata } from "next";

import { OverviewTab } from "@/components/dashboard/OverviewTab";
import { Tab } from "@/components/dashboard/Tab";

export const metadata: Metadata = {
  title: "Overview — Essex Local dashboard",
  description: "Your business at a glance. Private to you.",
};

export default function OverviewPage() {
  return (
    <Tab id="overview">
      <OverviewTab />
    </Tab>
  );
}
