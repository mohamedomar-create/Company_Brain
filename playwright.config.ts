import { defineConfig, devices } from "@playwright/test";
import { existsSync } from "node:fs";
import { assertTestTarget } from "./lib/test-target";

// Browser tests run against STAGING only. They read .env.staging (never committed, never .env.local,
// which points at production). Variables already set in the shell win over the file.
if (existsSync(".env.staging")) process.loadEnvFile(".env.staging");
assertTestTarget(process.env.NEXT_PUBLIC_SUPABASE_URL);
const STAGING_ENV = Object.fromEntries(
  ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "BRAIN_SERVER_SECRET", "AI_FX_EGP_PER_USD",
    "AI_MAX_OUTPUT_TOKENS", "AI_TIMEOUT_MS"].flatMap((k) => (process.env[k] ? [[k, process.env[k] as string]] : [])),
);

const PORT = 3100;
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 45_000,
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "off",
    locale: "ar-EG",
    // Optional: use an already-installed Chromium (e.g. PW_CHROMIUM_PATH=/opt/pw-browsers/chromium).
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
  },
  projects: [{ name: "mobile", use: { ...devices["Pixel 7"] } }],
  webServer: {
    // Builds with the staging variables (NEXT_PUBLIC_* are baked in at build time), into its own folder.
    command: `pnpm exec next build && pnpm exec next start -p ${PORT}`,
    url: `http://127.0.0.1:${PORT}/login`,
    reuseExistingServer: false,
    timeout: 300_000,
    // Node's fetch only uses HTTPS_PROXY when asked to (needed in proxied environments; harmless elsewhere).
    env: { ...STAGING_ENV, NEXT_DIST_DIR: ".next-e2e", NODE_USE_ENV_PROXY: "1", E2E_TEST_LOGIN: "true" },
  },
});
