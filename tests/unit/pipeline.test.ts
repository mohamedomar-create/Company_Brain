import { describe, expect, it } from "vitest";
import { bucketOf, pipeline } from "@/lib/work/pipeline";

describe("pipeline (item 22)", () => {
  it("maps stages to new → quoted → won/lost", () => {
    expect(["identified", "qualified", "quotation", "negotiation", "won", "lost"].map((s) => bucketOf(s as never)))
      .toEqual(["new", "new", "quoted", "quoted", "won", "lost"]);
  });
  it("totals each column per currency and counts unpriced deals", () => {
    const cols = pipeline([
      { id: "a", stage: "identified", value: 100000, currency: "EGP" },
      { id: "b", stage: "quotation", value: 250000.5, currency: "EGP" },
      { id: "c", stage: "negotiation", value: 3000, currency: "USD" },
      { id: "d", stage: "quotation", value: 1000, currency: "EGP" },
      { id: "e", stage: "won", value: null, currency: null },
    ] as never[]);
    expect(cols.map((c) => [c.bucket, (c.items as { id: string }[]).map((i) => i.id)])).toEqual([
      ["new", ["a"]], ["quoted", ["b", "c", "d"]], ["won", ["e"]], ["lost", []],
    ]);
    expect(cols[1].totals).toEqual({ EGP: 251000.5, USD: 3000 });
    expect(cols[2]).toMatchObject({ totals: {}, unpriced: 1 });
  });
});
