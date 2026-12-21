import { describe, expect, it } from "vitest";
import { nextTheme, parseTheme } from "@/lib/theme";

describe("theme", () => {
  it("anything unknown follows the phone", () => {
    expect(parseTheme(undefined)).toBe("system");
    expect(parseTheme("purple")).toBe("system");
    expect(parseTheme("dark")).toBe("dark");
  });
  it("the switch cycles automatic → light → dark → automatic", () => {
    expect([nextTheme("system"), nextTheme("light"), nextTheme("dark")]).toEqual(["light", "dark", "system"]);
  });
});
