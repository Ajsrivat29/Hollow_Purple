import type { Metadata } from "next";

import { AiToolsTab } from "@/components/dashboard/AiToolsTab";
import { Tab } from "@/components/dashboard/Tab";

export const metadata: Metadata = {
  title: "AI Tools — Essex Local dashboard",
  description: "This week’s ideas, Voice Inbox and Website Studio. Private to you.",
};

export default function AiToolsPage() {
  return (
    <Tab id="ai-tools">
      <AiToolsTab />
    </Tab>
  );
}
