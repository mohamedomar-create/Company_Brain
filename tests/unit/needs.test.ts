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

describe("Phase 5: requests in the 3 things", () => {
  it("a late payment promise comes right after overdue tasks; requests waiting on you before today's tasks", () => {
    expect(needsYou({ ...base, overdue: 1, mineToday: 2, lateCollections: 1, myRequests: 3 }).map((n) => n.key))
      .toEqual(["overdue", "lateCollections", "myRequests"]);
  });
  it("only admins are told about requests with no owner", () => {
    expect(needsYou({ ...base, unrouted: 2, isAdmin: false })).toEqual([]);
    expect(needsYou({ ...base, unrouted: 2 })).toEqual([{ key: "unrouted", count: 2, href: "/work?tab=requests" }]);
  });
});
