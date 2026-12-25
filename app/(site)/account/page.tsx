import type { Metadata } from "next";

import { AccountScreen } from "@/components/account/AccountScreen";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";

export const metadata: Metadata = {
  title: "Sign in or sign up — Essex Local",
  description: "Sign up or sign in to Essex Local with Google or your email. Business owners manage their listing here.",
  robots: { index: false, follow: false },
};

export default function AccountPage() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto min-h-[70vh] w-full max-w-[640px] px-4 py-8 sm:px-6 sm:py-12">
        <AccountScreen />
      </main>
      <SiteFooter />
    </>
  );
}
