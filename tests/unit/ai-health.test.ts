import { describe, expect, it } from "vitest";
import { assistantHealth } from "@/lib/ai/health";

const now = new Date("2026-12-18T12:00:00Z");
const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();

describe("assistant health", () => {
  it("is down with the real reason when the provider is not set up", () => {
    const h = assistantHealth({ missing: ["AI_API_KEY", "AI_MODEL"], failures: [{ reason: "not_configured", created_at: ago(5) }], lastSuccessAt: null, now });
    expect(h).toMatchObject({ down: true, reason: "not_configured", total7d: 1 });
  });
  it("is down after repeated provider failures with no success since", () => {
    const failures = [1, 2, 3].map((m) => ({ reason: "http_401", created_at: ago(m) }));
    expect(assistantHealth({ missing: [], failures, lastSuccessAt: ago(90), now })).toMatchObject({ down: true, reason: "http_401" });
  });
  it("is up when it answered after the failures", () => {
    const failures = [10, 11, 12].map((m) => ({ reason: "timeout", created_at: ago(m) }));
    expect(assistantHealth({ missing: [], failures, lastSuccessAt: ago(1), now }).down).toBe(false);
  });
  it("is down when the budget is used up", () => {
    expect(assistantHealth({ missing: [], failures: [{ reason: "budget", created_at: ago(3) }], lastSuccessAt: ago(60), now }))
      .toMatchObject({ down: true, reason: "budget" });
  });
  it("counts failures of the last 7 days by reason", () => {
    const failures = [{ reason: "timeout", created_at: ago(60) }, { reason: "timeout", created_at: ago(70) }, { reason: "budget", created_at: ago(8 * 24 * 60) }];
    expect(assistantHealth({ missing: [], failures, lastSuccessAt: ago(1), now }).byReason).toEqual({ timeout: 2 });
  });
});
