import { defineConfig, devices } from "@playwright/test";
import { existsSync } from "node:fs";

// Local runs read Supabase URL/keys and the synthetic-user password from .env.local (never committed).
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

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
    command: `pnpm start -p ${PORT}`,
    url: `http://127.0.0.1:${PORT}/login`,
    reuseExistingServer: false,
    timeout: 60_000,
    // Node's fetch only uses HTTPS_PROXY when asked to (needed in proxied environments; harmless elsewhere).
    env: { NODE_USE_ENV_PROXY: "1", E2E_TEST_LOGIN: "true" },
  },
});
