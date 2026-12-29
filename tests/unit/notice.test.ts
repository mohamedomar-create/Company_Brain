import { describe, expect, it } from "vitest";
import { t } from "@/lib/i18n";
import { noticeLines } from "@/lib/chat/notice";

const ar = t("ar");
const en = t("en");

describe("chat notices", () => {
  it("says who sent a task, in the member's language", () => {
    expect(noticeLines({ kind: "assigned", by: "Manager A" }, ar)).toEqual(["Manager A بعتلك مهمة جديدة — دوس «قبلت» عشان يعرف إنها وصلتك."]);
    expect(noticeLines({ kind: "accepted", by: "Sara" }, en)).toEqual(["Sara accepted the task."]);
  });

  it("gives the reason when a request is rejected", () => {
    expect(noticeLines({ kind: "request_rejected", note: "مفيش مخزون" }, ar)).toEqual(["الطلب بتاعك اترفض.", "السبب: مفيش مخزون"]);
    expect(noticeLines({ kind: "request_completed", note: null }, en)).toEqual(["Your request is complete."]);
  });

  it("lists only what has a count in the morning summary, in Arabic digits", () => {
    const lines = noticeLines({
      kind: "digest", due_today: 2, overdue: 0, pending_ack: 1, collections_due: 1, collections_late: 0, stale: 0, unrouted: 0,
      team_overdue: [{ name: "أحمد", count: 3 }, { name: "سارة", count: 1 }], escalate_after_days: 2,
    }, ar);
    expect(lines).toEqual([
      "صباح الخير — ده ملخص النهارده:",
      "مهام النهارده: ٢",
      "مهام مستنية تقبلها: ١",
      "وعود دفع ميعادها النهارده: ١",
      "متأخر في فريقك من ٢ يوم أو أكتر: أحمد (٣)، سارة (١)",
    ]);
  });

  it("uses Latin digits in English and ignores kinds it does not know", () => {
    expect(noticeLines({ kind: "digest", overdue: 12 }, en)).toEqual(["Good morning — here is today's summary:", "Overdue tasks: 12"]);
    expect(noticeLines({ kind: "something_new" }, en)).toBeNull();
  });
});
