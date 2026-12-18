import { afterEach, describe, expect, it, vi } from "vitest";

const base = {
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "x".repeat(30),
  BRAIN_SERVER_SECRET: "s".repeat(40),
  E2E_TEST_LOGIN: "true",
};

async function loadEnv(url: string) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", url);
  for (const [k, v] of Object.entries(base)) vi.stubEnv(k, v);
  return (await import("@/lib/env")).env();
}

afterEach(() => vi.unstubAllEnvs());

describe("test login is never on against production", () => {
  it("is forced off when the database is production, even with E2E_TEST_LOGIN=true", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await loadEnv("https://eqtdzyjujpyfremoojir.supabase.co")).E2E_TEST_LOGIN).toBe("false");
    spy.mockRestore();
  });
  it("stays on for staging", async () => {
    expect((await loadEnv("https://xcphcrgmcvoddphaorpi.supabase.co")).E2E_TEST_LOGIN).toBe("true");
  });
});
