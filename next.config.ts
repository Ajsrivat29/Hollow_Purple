import type { NextConfig } from "next";

import { securityHeaderRules } from "./lib/security-headers";

const tailwindLoader = "@tailwindcss/turbopack";

const nextConfig: NextConfig = {
  // The end-to-end tests build into their own folder so they never fight a running dev server.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  cacheComponents: true,
  // Amicable's server side: used as installed rather than bundled.
  serverExternalPackages: ["fastify", "@fastify/cookie", "@fastify/multipart", "@fastify/static", "mammoth", "unpdf"],
  partialPrefetching: true,
  // The customer pages and the business end have separate page frames; unknown addresses use the customer one.
  experimental: { globalNotFound: true },
  async headers() {
    return securityHeaderRules({
      production: process.env.NODE_ENV === "production",
      googleOidcBaseUrl: process.env.GOOGLE_OIDC_BASE_URL,
    });
  },
  // Where the owner pages lived before the dashboard had tabs. Query strings are carried over.
  async redirects() {
    return [
      { source: "/account/analytics", destination: "/dashboard/analytics", permanent: false },
      // Google sends the owner back here after connecting Gmail, which is now in Settings.
      { source: "/account/radar", has: [{ type: "query", key: "gmail" }], destination: "/dashboard/settings", permanent: false },
      { source: "/account/radar", destination: "/dashboard/inbox", permanent: false },
      { source: "/account/voice", destination: "/dashboard/ai-tools/voice", permanent: false },
      // Amicable's own screens live under /dashboard here.
      { source: "/app/tools", destination: "/dashboard/ai-tools", permanent: false },
      { source: "/app/insights", destination: "/dashboard/analytics", permanent: false },
      { source: "/app/:path*", destination: "/dashboard/:path*", permanent: false },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: [tailwindLoader],
        as: "*.css",
      },
    },
  },
  webpack(config) {
    // Production builds use Webpack. Compile Tailwind before Next.js bundles the global stylesheet.
    config.module.rules.push({
      test: /[\\/]app[\\/](globals|\(business\)[\\/]business)\.css$/,
      enforce: "pre",
      use: [tailwindLoader],
    });
    return config;
  },
};

export default nextConfig;
