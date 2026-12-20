import type { Metadata } from "next";

import { AnalyticsTab } from "@/components/dashboard/AnalyticsTab";
import { Tab } from "@/components/dashboard/Tab";

export const metadata: Metadata = {
  title: "Analytics — Essex Local dashboard",
  description: "Your business’s numbers in one place. Private to you.",
};

export default function AnalyticsPage() {
  return (
    <Tab id="analytics">
      <AnalyticsTab />
    </Tab>
  );
}
