import { describe, expect, it } from "vitest";
import { addDays, cairoToday, findDate, formatDay, withoutPhrase } from "@/lib/domain/dates";

// 2026-12-17 is a Thursday.
const TODAY = "2026-12-17";

describe("cairoToday", () => {
  it("uses Cairo time, not UTC", () => {
    expect(cairoToday(new Date("2026-12-17T22:30:00Z"))).toBe("2026-12-18"); // 00:30 in Cairo
    expect(cairoToday(new Date("2026-12-17T21:30:00Z"))).toBe("2026-12-17");
  });
  it("adds days across month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("findDate", () => {
  it.each([
    ["فكرني أكلم الدكتور بكرة", "2026-12-18", "بكرة"],
    ["فكّرني بكره الصبح", "2026-12-18", "بكره"],
    ["زيارة بعد بكرة", "2026-12-19", "بعد بكرة"],
    ["اتصل النهاردة", TODAY, "النهاردة"],
    ["عرض سعر يوم الأحد", "2026-12-20", "يوم الأحد"],
    ["عرض سعر الاتنين", "2026-12-21", "الاتنين"],
    ["remind me to call tomorrow", "2026-12-18", "tomorrow"],
    ["meeting on Monday", "2026-12-21", "Monday"],
    ["تسليم ٢٤/١٢", "2026-12-24", "٢٤/١٢"],
    ["تسليم 5/1", "2027-01-05", "5/1"],
    ["تسليم 3/2/2027", "2027-02-03", "3/2/2027"],
  ])("%s", (text, date, phrase) => {
    expect(findDate(text, TODAY)).toEqual({ kind: "date", date, phrase });
  });

  it("asks when the weekday is today", () => {
    expect(findDate("عرض سعر الخميس", TODAY)).toEqual({ kind: "ambiguous", options: [TODAY, "2026-12-24"], phrase: "الخميس" });
  });

  it("ignores text without a date and invalid dates", () => {
    expect(findDate("مستشفى النيل محتاجة ١٠ أجهزة", TODAY)).toBeNull();
    expect(findDate("تسليم 31/2", TODAY)).toBeNull();
    expect(findDate("Sunrise hospital", TODAY)).toBeNull();
  });
});

describe("helpers", () => {
  it("removes the date phrase from a title", () => {
    expect(withoutPhrase("أكلم الدكتور بكرة", "بكرة")).toBe("أكلم الدكتور");
    expect(withoutPhrase("عرض سعر يوم الأحد", "يوم الأحد")).toBe("عرض سعر");
  });
  it("formats absolute dates", () => {
    expect(formatDay("2026-12-24", "en")).toBe("Thu, 24 December 2026");
    expect(formatDay("2026-12-24", "ar")).toContain("الخميس");
  });
});
