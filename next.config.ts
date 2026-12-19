import type { NextConfig } from "next";

// Cache Components is off on purpose: every screen is private, per-user and request-time (ADR-014).
const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Browser tests build into their own folder so a staging build never replaces the normal one.
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
};

export default nextConfig;
