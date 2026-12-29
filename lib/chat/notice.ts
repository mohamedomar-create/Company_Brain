/**
 * Phase 5: what a system notice in the chat says, in the member's language and digits.
 * The database stores the facts (meta.notice); the words come from the dictionary here.
 * Pure, so it is unit-tested.
 */
import type { Dict } from "@/lib/i18n";
import { fmtNumber } from "@/lib/format";

export type Notice = {
  kind: string; by?: string; note?: string | null;
  due_today?: number; overdue?: number; pending_ack?: number; collections_due?: number; collections_late?: number;
  stale?: number; unrouted?: number; team_overdue?: { name: string; count: number }[]; escalate_after_days?: number | null;
};

const DIGEST_LINES: [keyof Notice, keyof Dict["chat"]["notice"]][] = [
  ["due_today", "dueToday"], ["overdue", "overdue"], ["pending_ack", "pendingAck"],
  ["collections_due", "collectionsDue"], ["collections_late", "collectionsLate"],
  ["stale", "stale"], ["unrouted", "unrouted"],
];

/** First line is the heading; the rest are bullet lines (digest only). Null for an unknown kind. */
export function noticeLines(n: Notice, d: Dict): string[] | null {
  const w = d.chat.notice;
  const num = (x: number) => fmtNumber(x, d.lang);
  const by = (s: string) => s.replace("{name}", n.by ?? "");
  switch (n.kind) {
    case "assigned": return [by(w.assigned)];
    case "accepted": return [by(w.accepted)];
    case "request_assigned": return [by(w.request_assigned)];
    case "request_completed":
    case "request_rejected": {
      const head = n.kind === "request_completed" ? w.request_completed : w.request_rejected;
      return n.note ? [head, w.reason.replace("{note}", n.note)] : [head];
    }
    case "digest": {
      const lines = [w.digest];
      for (const [key, label] of DIGEST_LINES) {
        const v = n[key];
        if (typeof v === "number" && v > 0) lines.push(w[label].replace("{n}", num(v)));
      }
      if (n.team_overdue?.length) {
        const list = n.team_overdue.map((p) => `${p.name} (${num(p.count)})`).join(d.lang === "ar" ? "، " : ", ");
        lines.push(w.team.replace("{days}", num(n.escalate_after_days ?? 1)).replace("{list}", list));
      }
      return lines;
    }
    default: return null;
  }
}
