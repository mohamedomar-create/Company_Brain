import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";

const cfg = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("@/lib/ai/config", () => ({ aiConfig: () => cfg.value }));
vi.mock("@/lib/env", () => ({ env: () => ({ BRAIN_SERVER_SECRET: "test-secret" }) }));
const { budgetedCall } = await import("@/lib/ai/budgeted");

function sb(reserve: { data: unknown; error: unknown }) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const client = {
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      return fn === "ai_reserve" ? reserve : { data: null, error: null };
    }),
  } as unknown as SupabaseClient;
  return { client, calls };
}
const ctx = { workspaceId: "w", userId: "u" };
const args = { purpose: "chat.interpret", system: "s", user: "u", schemaName: "x", schema: {}, output: z.object({}) };

describe("every assistant fallback is recorded with its reason", () => {
  it("no provider configured", async () => {
    cfg.value = null;
    const { client, calls } = sb({ data: null, error: null });
    expect(await budgetedCall(client, ctx, args)).toEqual({ ok: false, reason: "off" });
    expect(calls.map((c) => [c.fn, c.args.p_reason])).toEqual([["ai_log_failure", "not_configured"]]);
  });

  it("budget used up, and the budget ledger unreachable", async () => {
    cfg.value = { provider: "p", model: "m", priceInputUsdPerM: 1, priceOutputUsdPerM: 1, fxEgpPerUsd: 50, maxOutputTokens: 100, priceVersion: "v" };
    const full = sb({ data: { ok: false }, error: null });
    expect(await budgetedCall(full.client, ctx, args)).toEqual({ ok: false, reason: "budget" });
    expect(full.calls.at(-1)?.args.p_reason).toBe("budget");
    const down = sb({ data: null, error: { message: "boom" } });
    expect(await budgetedCall(down.client, ctx, args)).toEqual({ ok: false, reason: "error" });
    expect(down.calls.at(-1)?.args.p_reason).toBe("reserve_failed");
  });
});
