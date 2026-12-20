import { describe, expect, it } from "vitest";
import { parseMoney, parseQuantity, parseWorkCommand, splitFollowUp, stageMoves, taskActions } from "@/lib/domain/work";

describe("parseWorkCommand", () => {
  it.each([
    ["فرصة: مستشفى النيل محتاجة ١٠ أجهزة", { type: "opportunity", body: "مستشفى النيل محتاجة ١٠ أجهزة" }],
    ["opportunity - Nile Hospital 5 BiPAP", { type: "opportunity", body: "Nile Hospital 5 BiPAP" }],
    ["مهمة: أبعت العرض بكرة", { type: "task", body: "أبعت العرض بكرة" }],
    ["فكرني أكلم الدكتور بكرة", { type: "task", body: "أكلم الدكتور بكرة" }],
    ["remind me to call Dr. Ali tomorrow", { type: "task", body: "call Dr. Ali tomorrow" }],
    ["مهامي النهارده", { type: "list", list: "today" }],
    ["مهامي", { type: "list", list: "my_tasks" }],
    ["فرصي المفتوحة", { type: "list", list: "my_opportunities" }],
    ["مين عنده مهام متأخرة؟", { type: "list", list: "overdue" }],
    ["مش ١٠ أجهزة، هما ٦", { type: "correct", from: "10", to: "6" }],
    ["مش 10، 6", { type: "correct", from: "10", to: "6" }],
    ["not 10 units, it's 6", { type: "correct", from: "10", to: "6" }],
    // Multi-digit numbers are never split into two (used to read «45» as 4 → 5).
    ["مش 45 يوم دي غلط، هي 30", { type: "correct", from: "45", to: "30" }],
    ["مش ٤٥ يوم، هي ٣٠", { type: "correct", from: "45", to: "30" }],
    ["مش 45 يوم… 30", { type: "correct", from: "45", to: "30" }],
    ["لا مش ٤٥ يوم، الصح ٣٠ يوم", { type: "correct", from: "45", to: "30" }],
    ["مش 1.5 طن، 2", { type: "correct", from: "1.5", to: "2" }],
    ["not 45 days, it's 30", { type: "correct", from: "45", to: "30" }],
  ])("%s", (input, expected) => expect(parseWorkCommand(input)).toEqual(expected));

  it("leaves ordinary sentences alone", () => {
    expect(parseWorkCommand("الفرصة دي كويسة")).toBeNull();
    expect(parseWorkCommand("مش عارف")).toBeNull();
    expect(parseWorkCommand("مش ١٠، هما ١٠")).toBeNull();
    expect(parseWorkCommand("مش 45")).toBeNull();
    expect(parseWorkCommand("مش 45 يوم")).toBeNull();
    expect(parseWorkCommand("فرصة:")).toBeNull();
  });
});

describe("parseQuantity / parseMoney", () => {
  it.each([
    ["محتاجة ١٠ أجهزة BiPAP", 10], ["5 units", 5], ["x12 masks", 12], ["٣ جهاز", 3],
    ["عرض سعر الخميس", null], ["مستشفى 57357", null],
  ])("quantity %s", (t, q) => expect(parseQuantity(t)).toBe(q));

  it.each([
    ["بقيمة ٣٠٠ ألف جنيه", { value: 300000, currency: "EGP" }],
    ["200k EGP", { value: 200000, currency: "EGP" }],
    ["$2,000", { value: 2000, currency: "USD" }],
    ["١٫٥ مليون جنيه", { value: 1500000, currency: "EGP" }],
    ["1.5 مليون جنيه", { value: 1500000, currency: "EGP" }],
    ["٥٠٠٠ يورو", { value: 5000, currency: "EUR" }],
    ["٣٠٠ ألف", null],
    ["١٠ أجهزة", null],
  ])("money %s", (t, m) => expect(parseMoney(t)).toEqual(m));
});

describe("splitFollowUp", () => {
  it("separates the follow-up clause that holds the date", () => {
    expect(splitFollowUp("مستشفى النيل محتاجة ١٠ أجهزة BiPAP وعرض سعر الخميس", "الخميس"))
      .toEqual({ main: "مستشفى النيل محتاجة ١٠ أجهزة BiPAP", followUp: "عرض سعر" });
    expect(splitFollowUp("Nile needs 5 BiPAP, send quote Monday", "Monday"))
      .toEqual({ main: "Nile needs 5 BiPAP", followUp: "send quote" });
  });
  it("does not split without a date or when the date is in the first clause", () => {
    expect(splitFollowUp("مستشفى وادي النيل محتاجة أجهزة", null)).toEqual({ main: "مستشفى وادي النيل محتاجة أجهزة", followUp: null });
    expect(splitFollowUp("زيارة الخميس لمستشفى النيل", "الخميس")).toEqual({ main: "زيارة الخميس لمستشفى النيل", followUp: null });
  });
  it("does not cut a name that starts with و", () => {
    expect(splitFollowUp("مستشفى وادي النيل محتاجة ٥ أجهزة الخميس", "الخميس"))
      .toEqual({ main: "مستشفى وادي النيل محتاجة ٥ أجهزة الخميس", followUp: null });
    expect(splitFollowUp("مستشفى وادي النيل محتاجة ٥ أجهزة، وهتابع معاهم يوم الخميس", "يوم الخميس"))
      .toEqual({ main: "مستشفى وادي النيل محتاجة ٥ أجهزة", followUp: "هتابع معاهم" });
  });
});

describe("state rules mirror the database", () => {
  it("offers stage moves with the right requirements", () => {
    expect(stageMoves("quotation")).toEqual([
      { to: "identified", needs: "reason" }, { to: "qualified", needs: "reason" }, { to: "negotiation", needs: "none" },
      { to: "won", needs: "outcome" }, { to: "lost", needs: "outcome" },
    ]);
    expect(stageMoves("won")).toEqual([]);
  });
  it("offers task actions by role", () => {
    const me = { isAssignee: true, isCreator: true, canManage: true };
    expect(taskActions("open", me)).toEqual(["start", "complete", "cancel"]);
    expect(taskActions("pending_ack", { isAssignee: true, isCreator: false, canManage: true })).toEqual(["acknowledge"]);
    expect(taskActions("in_progress", { isAssignee: false, isCreator: false, canManage: true })).toEqual(["cancel"]);
    expect(taskActions("done", me)).toEqual([]);
  });
});
