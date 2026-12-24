import type { NextConfig } from "next";

// Cache Components is off on purpose: every screen is private, per-user and request-time (ADR-014).
const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The service worker must never be cached by the browser, so a new build reaches every phone.
  async headers() {
    return [{
      source: "/sw.js",
      headers: [
        { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" },
      ],
    }];
  },
  // Browser tests build into their own folder so a staging build never replaces the normal one.
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
};

export default nextConfig;
