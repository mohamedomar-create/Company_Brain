import type { NextConfig } from "next";

// Cache Components is off on purpose: every screen is private, per-user and request-time (ADR-014).
const nextConfig: NextConfig = {
  poweredByHeader: false,
};

export default nextConfig;
