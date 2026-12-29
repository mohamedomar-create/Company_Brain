/**
 * Phase 4: "the 3 things that need you" under the greeting. Most urgent first, only what has a count,
 * never more than three. Pure; labels come from the dictionary.
 * Phase 5 adds requests: payment promises past their date, requests waiting on you, and (admins)
 * requests nobody has been assigned yet.
 */
export type NeedKey = "overdue" | "review" | "mineToday" | "stale" | "pendingAck" | "lateCollections" | "myRequests" | "unrouted";
export type Need = { key: NeedKey; count: number; href: string };

export function needsYou(c: {
  overdue: number; review: number; mineToday: number; stale: number; pendingAck: number; isAdmin: boolean;
  lateCollections?: number; myRequests?: number; unrouted?: number;
}): Need[] {
  const all: Need[] = [
    { key: "overdue", count: c.overdue, href: "#decide" },
    { key: "lateCollections", count: c.lateCollections ?? 0, href: "/work?tab=requests" },
    { key: "pendingAck", count: c.pendingAck, href: "/work" },
    { key: "myRequests", count: c.myRequests ?? 0, href: "/work?tab=requests" },
    { key: "mineToday", count: c.mineToday, href: "/work" },
    { key: "unrouted", count: c.isAdmin ? c.unrouted ?? 0 : 0, href: "/work?tab=requests" },
    { key: "review", count: c.isAdmin ? c.review : 0, href: "/knowledge#review" },
    { key: "stale", count: c.stale, href: "#decide" },
  ];
  return all.filter((n) => n.count > 0).slice(0, 3);
}
