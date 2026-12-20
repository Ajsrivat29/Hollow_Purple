import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";

import "./globals.css";

const fraunces = localFont({
  src: [
    { path: "./fonts/fraunces.woff2", weight: "400 800", style: "normal" },
    { path: "./fonts/fraunces-italic.woff2", weight: "400 800", style: "italic" },
  ],
  variable: "--essex-display",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Essex Local — Independent businesses in Essex County, NJ",
  description:
    "Discover independent pharmacies, restaurants, cafés, salons and shops in Livingston, Millburn, Short Hills and across Essex County, New Jersey.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f9f4e9" },
    { media: "(prefers-color-scheme: dark)", color: "#1c231d" },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={fraunces.variable} data-scroll-behavior="smooth">
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}
