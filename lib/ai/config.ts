import "server-only";
import { env } from "@/lib/env";

export type AiConfig = {
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  priceInputUsdPerM: number;
  priceOutputUsdPerM: number;
  priceVersion: string;
  fxEgpPerUsd: number;
  maxOutputTokens: number;
  timeoutMs: number;
};

/** Returns null (manual mode) unless provider, model AND prices are all configured. No silent fallback. */
export function aiConfig(): AiConfig | null {
  const e = env();
  if (!e.AI_API_KEY || !e.AI_BASE_URL || !e.AI_MODEL) return null;
  if (e.AI_PRICE_INPUT_USD_PER_M === undefined || e.AI_PRICE_OUTPUT_USD_PER_M === undefined) return null;
  return {
    provider: e.AI_PROVIDER,
    baseUrl: e.AI_BASE_URL.replace(/\/$/, ""),
    apiKey: e.AI_API_KEY,
    model: e.AI_MODEL,
    priceInputUsdPerM: e.AI_PRICE_INPUT_USD_PER_M,
    priceOutputUsdPerM: e.AI_PRICE_OUTPUT_USD_PER_M,
    priceVersion: e.AI_PRICE_VERSION,
    fxEgpPerUsd: e.AI_FX_EGP_PER_USD,
    maxOutputTokens: e.AI_MAX_OUTPUT_TOKENS,
    timeoutMs: e.AI_TIMEOUT_MS,
  };
}
