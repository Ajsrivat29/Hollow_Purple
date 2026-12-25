import type { Metadata, Viewport } from "next";

import "@fontsource-variable/outfit";
import "@fontsource/josefin-sans/400.css";
import "@fontsource/josefin-sans/500.css";
import "@fontsource/josefin-sans/600.css";
import "@fontsource/josefin-sans/700.css";
import "../globals.css";

export const metadata: Metadata = {
  title: "Essex Local — Independent businesses in Essex County, NJ",
  description:
    "Discover independent pharmacies, restaurants, cafés, salons and shops in Livingston, Millburn, Short Hills and across Essex County, New Jersey.",
};

export const viewport: Viewport = { themeColor: "#0a0a0a", colorScheme: "dark" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" data-scroll-behavior="smooth">
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}
