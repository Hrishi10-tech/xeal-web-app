import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  // Every page is per-user and dynamic; see DECISIONS.md (Cache Components off).
  cacheComponents: false,
  experimental: {
    // The persisted dev cache went stale across dev-server restarts here and caused a full-reload loop.
    // Dev compiles are fast enough without it; production builds keep their cache.
    turbopackFileSystemCacheForDev: false,
  },
  serverExternalPackages: [
    "pg-boss",
    "pg",
    "@prisma/adapter-pg",
    "node-forge",
    "@signpdf/signpdf",
    "@signpdf/signer-p12",
    "@signpdf/placeholder-pdf-lib",
    "@signpdf/utils",
    "pdf-lib",
    "@pdf-lib/fontkit",
    "nodemailer",
    "sharp",
  ],
  outputFileTracingIncludes: {
    "/**": ["./assets/**/*", "./public/brand/**/*"],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      // Everything except /embed refuses framing (CSP frame-ancestors 'none' is set in src/proxy.ts too).
      { source: "/((?!embed/).*)", headers: [...securityHeaders, { key: "X-Frame-Options", value: "DENY" }] },
      // Embedded signing may be framed only by the org's allowlisted origins (CSP frame-ancestors in proxy).
      { source: "/embed/:path*", headers: securityHeaders },
    ];
  },
};

export default nextConfig;
