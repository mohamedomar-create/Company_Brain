import { describe, expect, it } from "vitest";
import { fmtDate, fmtMoney, fmtNumber, localDigits } from "@/lib/format";

describe("one digit system per language", () => {
  it("Arabic replies use Arabic-Indic digits for numbers and dates", () => {
    expect(localDigits("بتدفع بعد 45 يوم — مسجلة 2026-12-17", "ar")).toBe("بتدفع بعد ٤٥ يوم — مسجلة ٢٠٢٦-١٢-١٧");
    expect(localDigits("السعر 1,250.5 جنيه", "ar")).toBe("السعر ١٬٢٥٠٫٥ جنيه");
  });

  it("keeps model codes written with Latin letters as they are", () => {
    expect(localDigits("جهاز BiPAP A40 عدد 10", "ar")).toBe("جهاز BiPAP A40 عدد ١٠");
    expect(localDigits("V60 و ST30", "ar")).toBe("V60 و ST30");
  });

  it("English uses Latin digits, even for Arabic-Indic input", () => {
    expect(localDigits("pays after ٤٥ days", "en")).toBe("pays after 45 days");
  });

  it("formats dates and numbers the same way everywhere", () => {
    expect(fmtDate("2026-12-17", "ar")).toBe("١٧ ديسمبر");
    expect(fmtDate("2026-12-17", "en")).toBe("17 Dec");
    expect(fmtDate("2026-12-17", "ar", { today: "2027-01-02" })).toBe("١٧ ديسمبر ٢٠٢٦");
    expect(fmtDate("2026-12-17", "ar", { weekday: true })).toBe("الخميس ١٧ ديسمبر");
    expect(fmtDate("2026-12-16T23:30:00Z", "ar")).toBe("١٧ ديسمبر"); // Cairo date of a timestamp
    expect(fmtNumber(1250, "ar")).toBe("١٬٢٥٠");
    expect(fmtNumber(1250, "en")).toBe("1,250");
    expect(fmtMoney(1250, "EGP", "ar")).toBe("١٬٢٥٠ EGP");
  });
});
