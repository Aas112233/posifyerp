import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // Allows a production build to run alongside `next dev` by pointing it at a
  // separate output directory (used for CI/local verification).
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
