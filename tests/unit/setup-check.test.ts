import { describe, expect, it } from "vitest";
import { missingConfig } from "@/lib/setup-check";

const ok = {
  NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_0123456789abcdef",
  BRAIN_SERVER_SECRET: "x".repeat(64),
};

describe("missingConfig", () => {
  it("is empty when everything is set", () => expect(missingConfig(ok)).toEqual([]));
  it("names every missing variable (and never returns values)", () => {
    expect(missingConfig({})).toEqual(["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "BRAIN_SERVER_SECRET"]);
  });
  it("rejects a too-short secret and a URL with stray spaces/quotes", () => {
    expect(missingConfig({ ...ok, BRAIN_SERVER_SECRET: "short" })).toEqual(["BRAIN_SERVER_SECRET"]);
    expect(missingConfig({ ...ok, NEXT_PUBLIC_SUPABASE_URL: '"https://abc.supabase.co"' })).toEqual(["NEXT_PUBLIC_SUPABASE_URL"]);
  });
});
