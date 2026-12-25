import type { Metadata } from "next";

import { BusinessLoader } from "@/components/business/BusinessLoader";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/**
 * One app for every dashboard address. It lives in the layout, so moving between
 * screens keeps it running: the voice assistant carries on talking.
 */
export default function DashboardLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      <BusinessLoader />
      {children}
    </>
  );
}
