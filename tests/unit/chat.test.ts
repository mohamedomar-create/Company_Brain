import { describe, expect, it } from "vitest";
import { chatRequestSchema, noteTitle, parseCommand } from "@/lib/domain/chat";

describe("parseCommand", () => {
  it.each([
    ["سجل معلومة: مستشفى النيل بتدفع بعد ٦٠ يوم", "مستشفى النيل بتدفع بعد ٦٠ يوم"],
    ["سجّل ملاحظة - المورد اتأخر ٣ أسابيع", "المورد اتأخر ٣ أسابيع"],
    ["احفظ المعلومة دي: الدكتور أحمد بيفضل الاجتماعات الصبح", "الدكتور أحمد بيفضل الاجتماعات الصبح"],
    ["note: Nile Hospital prefers Sunday deliveries", "Nile Hospital prefers Sunday deliveries"],
    ["Note - multi\nline", "multi\nline"],
  ])("captures notes: %s", (input, content) => {
    expect(parseCommand(input)).toEqual({ type: "note", content });
  });

  it("does not treat ordinary sentences as commands", () => {
    expect(parseCommand("مستشفى النيل محتاجة ١٠ أجهزة BiPAP")).toBeNull();
    expect(parseCommand("سجل معلومة:")).toBeNull();
    expect(parseCommand("I took a note of it")).toBeNull();
  });

  it("recognises help and later-stage quick actions", () => {
    expect(parseCommand("مساعدة؟")).toEqual({ type: "help" });
    expect(parseCommand("مهامي النهارده")).toEqual({ type: "later", feature: "tasks" });
    expect(parseCommand("My open opportunities")).toEqual({ type: "later", feature: "opportunities" });
  });
});

describe("noteTitle", () => {
  it("uses the first line and cuts long text on a word boundary", () => {
    expect(noteTitle("سطر أول\nسطر تاني")).toBe("سطر أول");
    const long = "كلمة ".repeat(30).trim();
    const title = noteTitle(long);
    expect(title.length).toBeLessThanOrEqual(61);
    expect(title.endsWith("…")).toBe(true);
    expect(title).not.toMatch(/ …$/);
  });
});

describe("chatRequestSchema", () => {
  it("accepts a uuid client key and trims text", () => {
    const r = chatRequestSchema.parse({ clientKey: "3f1c2b8e-1d2a-4c3b-9e8f-0a1b2c3d4e5f", text: "  أهلا  " });
    expect(r.text).toBe("أهلا");
  });
  it.each([
    { clientKey: "short", text: "x" },
    { clientKey: "3f1c2b8e-1d2a-4c3b-9e8f-0a1b2c3d4e5f", text: "   " },
    { clientKey: "3f1c2b8e-1d2a-4c3b-9e8f-0a1b2c3d4e5f", text: "x".repeat(4001) },
    { clientKey: "bad key with spaces!", text: "x" },
  ])("rejects invalid input %#", (body) => {
    expect(chatRequestSchema.safeParse(body).success).toBe(false);
  });
});
