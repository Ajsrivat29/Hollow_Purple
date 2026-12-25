import type { Metadata } from "next";

import { PublicLoader } from "@/components/business/PublicLoader";

export const metadata: Metadata = {
  title: "Essex Local",
  robots: { index: false, follow: false },
};

export default function Page() {
  return <PublicLoader />;
}
