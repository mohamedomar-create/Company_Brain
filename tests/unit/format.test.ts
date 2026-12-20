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

describe("metadata separator (Arabic zero ٠ looks like ·)", () => {
  it("Arabic uses «، » between bits of metadata, and the pages that show dates use it", async () => {
    const { readFileSync } = await import("node:fs");
    const { t } = await import("@/lib/i18n");
    expect(t("ar").sep).toBe("، ");
    for (const f of ["components/chat.tsx", "app/(app)/knowledge/page.tsx", "components/assistant-status.tsx"]) {
      const code = readFileSync(f, "utf8").split("\n").filter((l) => !/^\s*(\*|\/\/)/.test(l)).join("\n");
      expect(code, f).not.toMatch(/·/);
    }
  });
});

describe("localDigits leaves codes alone", () => {
  it("never half-converts a UUID, URL or product code", async () => {
    const { localDigits } = await import("@/lib/format");
    const id = "a2b7e5c2-9079-4d38-9300-6b5913d42b97";
    expect(localDigits(`retry check ${id}`, "ar")).toBe(`retry check ${id}`);
    expect(localDigits("BiPAP2 و 10 أجهزة بـ 1,250.5 جنيه، 20-12-2026", "ar")).toBe("BiPAP2 و ١٠ أجهزة بـ ١٬٢٥٠٫٥ جنيه، ٢٠-١٢-٢٠٢٦");
    expect(localDigits("https://x.test/a/12", "ar")).toBe("https://x.test/a/12");
  });
});
