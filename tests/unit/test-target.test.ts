import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { assertTestTarget, isProductionDb, PRODUCTION_SUPABASE_REFS, STAGING_SUPABASE_REFS } from "@/lib/test-target";

const PROD = `https://${PRODUCTION_SUPABASE_REFS[0]}.supabase.co`;
const STAGING = `https://${STAGING_SUPABASE_REFS[0]}.supabase.co`;

describe("test target guard", () => {
  it("recognises the production database", () => {
    expect(isProductionDb(PROD)).toBe(true);
    expect(isProductionDb(`${PROD}/`)).toBe(true);
    expect(isProductionDb(STAGING)).toBe(false);
  });

  it("refuses production, unknown and missing URLs; allows staging and local", () => {
    expect(() => assertTestTarget(PROD)).toThrow(/production/i);
    expect(() => assertTestTarget("https://someotherref.supabase.co")).toThrow(/staging/i);
    expect(() => assertTestTarget(undefined)).toThrow(/staging/i);
    expect(() => assertTestTarget(STAGING)).not.toThrow();
    expect(() => assertTestTarget("http://127.0.0.1:54321")).not.toThrow();
  });

  it("Playwright aborts before any test when pointed at production", () => {
    const run = spawnSync("pnpm", ["exec", "playwright", "test", "--list"], {
      encoding: "utf8",
      env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: PROD, E2E_PASSWORD: "x".repeat(16) },
    });
    expect(run.status).not.toBe(0);
    expect(`${run.stdout}${run.stderr}`).toMatch(/refusing to run tests against the production database/i);
  }, 60_000);
});
