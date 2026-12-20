import type { Metadata } from "next";

import { SettingsTab } from "@/components/dashboard/SettingsTab";
import { Tab } from "@/components/dashboard/Tab";

export const metadata: Metadata = {
  title: "Settings — Essex Local dashboard",
  description: "Your profile, sign-in and data sources. Private to you.",
};

export default function SettingsPage() {
  return (
    <Tab id="settings">
      <SettingsTab />
    </Tab>
  );
}
