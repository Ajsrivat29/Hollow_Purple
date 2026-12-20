import type { Metadata } from "next";

import { CustomersTab } from "@/components/dashboard/CustomersTab";
import { Tab } from "@/components/dashboard/Tab";

export const metadata: Metadata = {
  title: "Customers — Essex Local dashboard",
  description: "Customer messages, reviews and visitors. Private to you.",
};

export default function CustomersPage() {
  return (
    <Tab id="customers">
      <CustomersTab />
    </Tab>
  );
}
