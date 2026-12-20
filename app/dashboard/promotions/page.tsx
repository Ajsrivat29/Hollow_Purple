import type { Metadata } from "next";

import { PromotionsTab } from "@/components/dashboard/PromotionsTab";
import { Tab } from "@/components/dashboard/Tab";

export const metadata: Metadata = {
  title: "Promotions — Essex Local dashboard",
  description: "Your offers and how they did. Private to you.",
};

export default function PromotionsPage() {
  return (
    <Tab id="promotions">
      <PromotionsTab />
    </Tab>
  );
}
