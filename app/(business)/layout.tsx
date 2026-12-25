import type { Metadata, Viewport } from "next";

import "@fontsource-variable/outfit";
import "@fontsource/josefin-sans/400.css";
import "@fontsource/josefin-sans/500.css";
import "@fontsource/josefin-sans/600.css";
import "@fontsource/josefin-sans/700.css";
import "./business.css";

export const metadata: Metadata = {
  title: "Essex Local for business",
  description: "Your business workspace.",
};

export const viewport: Viewport = { themeColor: "#0a0a0a", colorScheme: "dark" };

/** The frame for the business end. A separate root from the customer pages, so the two themes never mix. */
export default function BusinessRootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      {/* "platform" is the hook Amicable's stylesheets style the workspace by. */}
      <body className="platform min-h-dvh antialiased">{children}</body>
    </html>
  );
}
