import { normalizeForMatch } from "@/lib/domain/dates";
import { parseMoney, parseQuantity, type Money } from "@/lib/domain/work";

/**
 * The model proposes; these checks keep only what the employee actually wrote.
 * A name, number or date phrase that does not appear in the message is dropped (never invented).
 */
const norm = (s: string) => ` ${normalizeForMatch(s).replace(/[^\p{L}\p{N}.]+/gu, " ").replace(/\s+/g, " ").trim()} `;

export function mentioned(phrase: string | null | undefined, text: string): boolean {
  const p = phrase ? norm(phrase).trim() : "";
  return p.length >= 2 && norm(text).includes(` ${p} `);
}

function numberMentioned(n: number, text: string): boolean {
  const t = norm(text);
  return [n, n / 1000, n / 1_000_000].some((v) => Number.isFinite(v) && v > 0 && t.includes(` ${String(v)} `));
}

export function groundedQuantity(text: string, proposed: number | null | undefined): number | null {
  const own = parseQuantity(text);
  if (own) return own;
  return proposed && Number.isInteger(proposed) && proposed > 0 && numberMentioned(proposed, text) ? proposed : null;
}

const CURRENCY_WORDS: Record<Money["currency"], RegExp> = {
  EGP: /(?:جنيه|جنية|ج\.?م|egp|le\b|pounds?)/iu,
  USD: /(?:دولار|\$|usd|dollars?)/iu,
  EUR: /(?:يورو|€|eur|euros?)/iu,
};

export function groundedMoney(text: string, value: number | null | undefined, currency: string | null | undefined): Money | null {
  const own = parseMoney(text);
  if (own) return own;
  const cur = currency?.toUpperCase() as Money["currency"] | undefined;
  if (value == null || !cur || !(cur in CURRENCY_WORDS)) return null;
  return CURRENCY_WORDS[cur].test(text) && numberMentioned(value, text) ? { value, currency: cur } : null;
}
