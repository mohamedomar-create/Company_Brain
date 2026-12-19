import { describe, expect, it } from "vitest";
import { numbersIn, titleMismatch } from "@/lib/knowledge/consistency";

describe("title/text consistency checker", () => {
  it("reads Arabic and Latin digits, thousands and decimals as numbers", () => {
    expect(numbersIn("بعد ٤٥ يوم و 30 يوم و 1,500 جنيه و ٢٫٥٪")).toEqual(["45", "30", "1500", "2.5"]);
  });
  it("flags a title whose number is not in the text", () => {
    expect(titleMismatch("مستشفى الأمل بتدفع بعد ٤٥ يوم", "مستشفى الأمل بتدفع بعد 30 يوم")).toEqual(["45"]);
  });
  it("accepts matching numbers in either digit system", () => {
    expect(titleMismatch("الدفع بعد 30 يوم", "الدفع بعد ٣٠ يوم من التوريد")).toEqual([]);
  });
  it("ignores a number cut off at the end of a shortened title", () => {
    expect(titleMismatch("كود الصنف 12…", "كود الصنف 123456789")).toEqual([]);
  });
});
