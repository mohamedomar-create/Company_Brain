import { describe, expect, it } from "vitest";
import { needsYou } from "@/lib/dashboard/needs";

const base = { overdue: 0, review: 0, mineToday: 0, stale: 0, pendingAck: 0, isAdmin: true };
describe("the 3 things that need you", () => {
  it("lists at most three, most urgent first, skipping empty ones", () => {
    expect(needsYou({ ...base, overdue: 2, review: 5, mineToday: 1, stale: 3 }).map((n) => n.key))
      .toEqual(["overdue", "mineToday", "review"]);
  });
  it("only admins are asked to review notes", () => {
    expect(needsYou({ ...base, review: 5, isAdmin: false })).toEqual([]);
  });
  it("nothing waiting: an empty list (the greeting says all clear)", () => {
    expect(needsYou(base)).toEqual([]);
  });
});
