import { describe, expect, it } from "vitest";
import { applyListFilter, customersIn, oneLine, parseListFilter } from "@/lib/knowledge/filters";

const note = (title: string, extra: Partial<{ kind: string; status: string; verification: string; content: string }> = {}) => ({
  title, content: extra.content ?? title, kind: extra.kind ?? "observation",
  status: extra.status ?? "published", verification: extra.verification ?? "unverified",
});
const nile = { id: "00000000-0000-0000-0000-000000000001", name: "مستشفى النيل", aliases: ["Nile Hospital"] };
const amal = { id: "00000000-0000-0000-0000-000000000002", name: "مستشفى الأمل", aliases: [] };
const items = [
  note("مستشفى النيل بتدفع بعد ٤٥ يوم", { verification: "verified" }),
  note("Nile Hospital prefers Sunday delivery"),
  note("مستشفي الامل بتستلم الأحد", { status: "draft" }),
  note("سياسة المرتجعات", { kind: "policy" }),
];

describe("knowledge filter chips", () => {
  it("ignores unknown values in the address bar", () => {
    expect(parseListFilter({ kind: "x", st: "y", c: "z" })).toEqual({ kind: undefined, status: undefined, customer: undefined });
  });
  it("filters by status: confirmed, unconfirmed, draft", () => {
    expect(applyListFilter(items, { status: "confirmed" }, []).map((i) => i.title)).toEqual([items[0].title]);
    expect(applyListFilter(items, { status: "draft" }, [])).toHaveLength(1);
    expect(applyListFilter(items, { status: "unconfirmed" }, [])).toHaveLength(2);
  });
  it("filters by type", () => {
    expect(applyListFilter(items, { kind: "policy" }, [])).toHaveLength(1);
  });
  it("finds a customer under any known spelling (ى/ي, أ/ا, English alias)", () => {
    expect(applyListFilter(items, { customer: nile.id }, [nile, amal])).toHaveLength(2);
    expect(applyListFilter(items, { customer: amal.id }, [nile, amal])).toHaveLength(1);
  });
  it("offers chips only for customers the notes mention, most mentioned first", () => {
    expect(customersIn(items, [amal, nile, { id: "3", name: "شركة بعيدة" }]).map((c) => [c.name, c.count]))
      .toEqual([["مستشفى النيل", 2], ["مستشفى الأمل", 1]]);
  });
  it("one-line preview", () => {
    expect(oneLine("سطر\nتاني   وتالت")).toBe("سطر تاني وتالت");
    expect(oneLine("x".repeat(200), 10)).toHaveLength(10);
  });
});
