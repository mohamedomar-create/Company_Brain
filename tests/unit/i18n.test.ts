import { describe, expect, it } from "vitest";
import { dictionaries, parseLang } from "@/lib/i18n";

describe("i18n", () => {
  it("has the same non-empty keys in Arabic and English", () => {
    expect(Object.keys(dictionaries.en).sort()).toEqual(Object.keys(dictionaries.ar).sort());
    for (const lang of ["ar", "en"] as const)
      for (const v of Object.values(dictionaries[lang])) expect(String(v).trim()).not.toBe("");
  });
  it("holds only plain data (it is passed to client components, which cannot receive functions)", () => {
    const walk = (v: unknown, path: string): void => {
      expect(typeof v, path).not.toBe("function");
      if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
    };
    for (const lang of ["ar", "en"] as const) walk(dictionaries[lang], lang);
  });
  it("defaults to Arabic", () => {
    expect(parseLang(undefined)).toBe("ar");
    expect(parseLang("fr")).toBe("ar");
    expect(parseLang("en")).toBe("en");
  });
});
