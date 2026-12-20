import type { NextConfig } from "next";

const tailwindLoader = "@tailwindcss/turbopack";

const nextConfig: NextConfig = {
  // The end-to-end tests build into their own folder so they never fight a running dev server.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  cacheComponents: true,
  partialPrefetching: true,
  // Where the owner pages lived before the dashboard had tabs. Query strings are carried over.
  async redirects() {
    return [
      { source: "/account/analytics", destination: "/dashboard/analytics", permanent: false },
      // Google sends the owner back here after connecting Gmail, which is now in Settings.
      { source: "/account/radar", has: [{ type: "query", key: "gmail" }], destination: "/dashboard/settings", permanent: false },
      { source: "/account/radar", destination: "/dashboard/customers", permanent: false },
      { source: "/account/voice", destination: "/dashboard/ai-tools/voice", permanent: false },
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
      test: /[\\/]app[\\/]globals\.css$/,
      enforce: "pre",
      use: [tailwindLoader],
    });
    return config;
  },
};

export default nextConfig;
