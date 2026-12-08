import { describe, expect, it, vi } from "vitest";
import { AiError, structuredCall } from "@/lib/ai/adapter";
import type { AiConfig } from "@/lib/ai/config";
import { costEgp, estimateTokens, maxReservationEgp } from "@/lib/ai/cost";

const prices = { priceInputUsdPerM: 0.1, priceOutputUsdPerM: 0.4, fxEgpPerUsd: 54 };

describe("cost math", () => {
  it("matches the spec's planning example (3,000 in / 400 out at 0.10/0.40 USD per M)", () => {
    // 31,200 calls ≈ USD 14.352 ≈ EGP 775 in spec §8
    expect(costEgp(prices, 3000, 400) * 31_200).toBeCloseTo(775.0, 0);
  });
  it("reserves more than the realistic cost of the same call", () => {
    const max = maxReservationEgp(prices, 3000 * 2.5, 500);
    expect(max).toBeGreaterThan(costEgp(prices, 3000, 400));
  });
  it("estimates tokens conservatively", () => {
    expect(estimateTokens("x".repeat(250))).toBe(100);
  });
});

const cfg: AiConfig = {
  provider: "test", baseUrl: "https://ai.example.test/v1", apiKey: "k", model: "m",
  priceInputUsdPerM: 0.1, priceOutputUsdPerM: 0.4, priceVersion: "v1", fxEgpPerUsd: 54,
  maxOutputTokens: 500, timeoutMs: 2000,
};
const args = { system: "s", user: "u", schemaName: "x", schema: { type: "object" } };

describe("structuredCall", () => {
  it("sends a JSON-schema request and returns parsed JSON with usage", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: '{"intent":"chat"}' } }],
      usage: { prompt_tokens: 120, completion_tokens: 15 },
    })));
    const out = await structuredCall(cfg, args, fetchMock as unknown as typeof fetch);
    expect(out).toEqual({ json: { intent: "chat" }, usage: { inputTokens: 120, outputTokens: 15 } });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://ai.example.test/v1/chat/completions");
    const sent = JSON.parse(String(init.body));
    expect(sent.response_format.type).toBe("json_schema");
    expect(sent.max_tokens).toBe(500);
    expect(sent.tools).toBeUndefined();
  });

  it("reports non-JSON output as invalid_output", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: "hello" } }] })));
    await expect(structuredCall(cfg, args, fetchMock as unknown as typeof fetch))
      .rejects.toMatchObject({ code: "invalid_output" });
  });

  it("marks 4xx as not billed and 5xx as possibly billed, without leaking the body", async () => {
    const r400 = vi.fn(async () => new Response("secret details", { status: 400 }));
    const r500 = vi.fn(async () => new Response("secret details", { status: 503 }));
    const e1 = (await structuredCall(cfg, args, r400 as unknown as typeof fetch).catch((e) => e)) as AiError;
    const e2 = (await structuredCall(cfg, args, r500 as unknown as typeof fetch).catch((e) => e)) as AiError;
    expect(e1).toMatchObject({ code: "http", maybeBilled: false });
    expect(e2).toMatchObject({ code: "http", maybeBilled: true });
    expect(e1.message).not.toContain("secret");
  });

  it("times out", async () => {
    const hang = vi.fn((_: string, init: RequestInit) => new Promise<Response>((_, reject) => {
      init.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
    }));
    await expect(structuredCall({ ...cfg, timeoutMs: 20 }, args, hang as unknown as typeof fetch))
      .rejects.toMatchObject({ code: "timeout" });
  });
});
