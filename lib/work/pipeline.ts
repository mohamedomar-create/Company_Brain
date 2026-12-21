import type { Stage } from "@/lib/domain/work";

/** Item 22: the four columns a salesperson thinks in. */
export type Bucket = "new" | "quoted" | "won" | "lost";
export const BUCKETS: Bucket[] = ["new", "quoted", "won", "lost"];
export const bucketOf = (s: Stage): Bucket =>
  s === "won" ? "won" : s === "lost" ? "lost" : s === "quotation" || s === "negotiation" ? "quoted" : "new";

type Opp = { stage: Stage; value: number | null; currency: string | null };
export type Column<T> = { bucket: Bucket; items: T[]; totals: Record<string, number>; unpriced: number };

/** Opportunities grouped new → quoted → won/lost, each column with its value per currency (never mixed). */
export function pipeline<T extends Opp>(opps: T[]): Column<T>[] {
  return BUCKETS.map((bucket) => {
    const items = opps.filter((o) => bucketOf(o.stage) === bucket);
    const totals: Record<string, number> = {};
    let unpriced = 0;
    for (const o of items) {
      if (o.value != null && o.currency) totals[o.currency] = Math.round(((totals[o.currency] ?? 0) + Number(o.value)) * 100) / 100;
      else unpriced++;
    }
    return { bucket, items, totals, unpriced };
  });
}
