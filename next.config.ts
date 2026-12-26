import type { NextConfig } from "next";

// Pages get a per-request nonce policy from src/proxy.ts. This one covers everything else (API JSON, the MCP
// endpoint, static files), none of which should ever load or run anything.
const csp = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

const config: NextConfig = {
  // Both ship native/WASM assets that must be loaded from node_modules, not bundled.
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          { key: "Permissions-Policy", value: "microphone=(self), camera=(), geolocation=(), payment=()" },
        ],
      },
      { source: "/(api|mcp)(.*)", headers: [{ key: "Content-Security-Policy", value: csp }] },
    ];
  },
};

export default config;
