/** Pure cost math (EGP). Kept separate so it is unit-tested without a provider. */

export type Prices = { priceInputUsdPerM: number; priceOutputUsdPerM: number; fxEgpPerUsd: number };

/** Conservative token estimate: Arabic averages fewer characters per token than English. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 2.5);
}

export function costEgp(p: Prices, inputTokens: number, outputTokens: number): number {
  const usd = (inputTokens * p.priceInputUsdPerM + outputTokens * p.priceOutputUsdPerM) / 1_000_000;
  return round6(usd * p.fxEgpPerUsd);
}

/** Maximum we reserve before a call: estimated input + full output allowance, plus 25% margin. */
export function maxReservationEgp(p: Prices, promptChars: number, maxOutputTokens: number): number {
  const input = Math.ceil(promptChars / 2.5) + 300; // + schema/format overhead
  return round6(costEgp(p, input, maxOutputTokens) * 1.25);
}

// Six decimals: a single call can cost ~0.02 EGP, so coarser rounding distorts monthly totals.
const round6 = (n: number) => Math.round(n * 1_000_000) / 1_000_000;
