/**
 * Phase 4: "the 3 things that need you" under the greeting. Most urgent first, only what has a count,
 * never more than three. Pure; labels come from the dictionary.
 */
export type NeedKey = "overdue" | "review" | "mineToday" | "stale" | "pendingAck";
export type Need = { key: NeedKey; count: number; href: string };

export function needsYou(c: { overdue: number; review: number; mineToday: number; stale: number; pendingAck: number; isAdmin: boolean }): Need[] {
  const all: Need[] = [
    { key: "overdue", count: c.overdue, href: "#decide" },
    { key: "pendingAck", count: c.pendingAck, href: "/work" },
    { key: "mineToday", count: c.mineToday, href: "/work" },
    { key: "review", count: c.isAdmin ? c.review : 0, href: "/knowledge#review" },
    { key: "stale", count: c.stale, href: "#decide" },
  ];
  return all.filter((n) => n.count > 0).slice(0, 3);
}
