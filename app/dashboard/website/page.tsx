import type { Metadata } from "next";

import { Tab } from "@/components/dashboard/Tab";
import { WebsiteTab } from "@/components/dashboard/WebsiteTab";

export const metadata: Metadata = {
  title: "Website — Essex Local dashboard",
  description: "Your website and listing. Private to you.",
};

export default function WebsitePage() {
  return (
    <Tab id="website">
      <WebsiteTab />
    </Tab>
  );
}
