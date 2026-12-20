import { describe, expect, it } from "vitest";
import { filterReview, needsRecheck } from "@/lib/knowledge/review";

describe("needsRecheck (item 21)", () => {
  const now = new Date("2026-12-20T10:00:00Z");
  it("flags a published note unconfirmed for over 90 days", () => {
    expect(needsRecheck({ status: "published", verified_at: null, created_at: "2026-09-01T00:00:00Z" }, now)).toBe(true);
    expect(needsRecheck({ status: "published", verified_at: "2026-09-01T00:00:00Z" }, now)).toBe(true);
  });
  it("leaves recent, re-confirmed and unpublished notes alone", () => {
    expect(needsRecheck({ status: "published", verified_at: "2026-12-01T00:00:00Z", created_at: "2025-01-01T00:00:00Z" }, now)).toBe(false);
    expect(needsRecheck({ status: "published", created_at: "2026-11-01T00:00:00Z" }, now)).toBe(false);
    expect(needsRecheck({ status: "draft", created_at: "2025-01-01T00:00:00Z" }, now)).toBe(false);
  });
});

describe("filterReview (item 20)", () => {
  const items = [
    { id: "a", kind: "observation", author_id: "u1", created_at: "2026-12-17T21:30:00Z" }, // 17 Dec 23:30 Cairo
    { id: "b", kind: "policy_draft", author_id: "u2", created_at: "2026-12-18T22:30:00Z" }, // 19 Dec 00:30 Cairo
    { id: "c", kind: "experience", author_id: "u1", created_at: "2026-12-19T10:00:00Z" },
  ];
  const ids = (f: Parameters<typeof filterReview>[1]) => filterReview(items, f).map((i) => i.id);
  it("filters by type, author and Cairo day", () => {
    expect(ids({})).toEqual(["a", "b", "c"]);
    expect(ids({ kind: "policy" })).toEqual(["b"]);
    expect(ids({ author: "u1" })).toEqual(["a", "c"]);
    expect(ids({ from: "2026-12-18" })).toEqual(["b", "c"]);
    expect(ids({ to: "2026-12-17" })).toEqual(["a"]);
    expect(ids({ author: "u1", from: "2026-12-19", to: "2026-12-19" })).toEqual(["c"]);
  });
});
