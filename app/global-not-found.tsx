import type { Metadata } from "next";

import NotFound from "./(site)/not-found";
import RootLayout from "./(site)/layout";

export const metadata: Metadata = { title: "Page not found — Essex Local" };

/** An address nothing answers to. With two page frames, Next.js needs to be told which one that uses. */
export default function GlobalNotFound() {
  return (
    <RootLayout>
      <NotFound />
    </RootLayout>
  );
}
