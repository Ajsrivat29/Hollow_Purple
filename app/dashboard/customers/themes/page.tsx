import type { Metadata } from "next";

import { Tab } from "@/components/dashboard/Tab";
import { ThemesScreen } from "@/components/themes/ThemesScreen";

export const metadata: Metadata = {
  title: "What customers keep saying — Essex Local dashboard",
  description: "Top praise, top complaints and one thing to fix, from your own reviews. Private to you.",
};

export default function ThemesPage() {
  return (
    <Tab id="customers">
      <ThemesScreen />
    </Tab>
  );
}
