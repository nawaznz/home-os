import type { NextConfig } from "next";
import { randomBytes } from "node:crypto";
import { securityHeaders } from "./src/server/security-headers";

/**
 * One id per build, shared by the server and the pages it serves. A page that
 * finds the server on a different build reloads itself (see src/client/version.ts),
 * so an installed app never keeps running old code after a deploy.
 */
const buildId =
  process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 12) ??
  `${new Date().toISOString().slice(0, 16).replace(/\D/g, "")}-${randomBytes(3).toString("hex")}`;

const nextConfig: NextConfig = {
  poweredByHeader: false,
  cacheComponents: true,
  partialPrefetching: true,
  generateBuildId: async () => buildId,
  env: { APP_BUILD_ID: buildId },
  // Native password hashing; load it from node_modules rather than bundling it.
  serverExternalPackages: ["@node-rs/argon2"],
  async headers() {
    return [
      // Security and no-indexing headers on every response.
      { source: "/:path*", headers: securityHeaders(process.env.NODE_ENV !== "production") },
      {
        // The browser must always fetch the service worker fresh so updates are found.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};

export default nextConfig;
