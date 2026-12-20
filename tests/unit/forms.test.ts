import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { fieldError, parseDayInput } from "@/lib/forms";

describe("dates typed by hand (item 11)", () => {
  it("understands the picker's value and day/month/year typed in Arabic or Latin digits", () => {
    expect(parseDayInput("2026-12-24")).toBe("2026-12-24");
    expect(parseDayInput("24/12/2026")).toBe("2026-12-24");
    expect(parseDayInput("٢٤/١٢/٢٠٢٦")).toBe("2026-12-24");
    expect(parseDayInput("24-12-2026")).toBe("2026-12-24");
    expect(parseDayInput("24.12.2026")).toBe("2026-12-24");
    expect(parseDayInput("")).toBeNull();
  });
  it("refuses impossible dates instead of guessing", () => {
    expect(parseDayInput("31/02/2026")).toBe("bad");
    expect(parseDayInput("بكرة")).toBe("bad");
    expect(parseDayInput("2026-13-01")).toBe("bad");
  });
});

describe("errors name the field and the problem (item 11)", () => {
  const schema = z.object({ title: z.string().trim().min(1).max(5), due: z.string().refine(() => false), qty: z.number().int() });
  const issues = (v: unknown) => schema.safeParse(v).error!.issues;
  it("says which field and why", () => {
    expect(fieldError(issues({ title: "", due: "", qty: 1 }))).toEqual({ field: "title", problem: "required" });
    expect(fieldError(issues({ title: "toolong", due: "", qty: 1 }))).toEqual({ field: "title", problem: "too_long" });
    expect(fieldError(issues({ title: "ok", due: "x", qty: 1 }), ["due"])).toEqual({ field: "due", problem: "date" });
    expect(fieldError(issues({ title: "ok", due: "x", qty: 1.5 }).slice(1), ["due"])).toEqual({ field: "qty", problem: "number" });
  });
});

/** Acceptance test 11: no browser-native alert/confirm, and no form left to the browser's English validation bubble. */
describe("no browser-native messages (item 12)", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(tsx|ts)$/.test(f)) files.push(p);
    }
  };
  for (const d of ["app", "components", "lib"]) walk(join(__dirname, "../..", d));

  it("never calls alert(), confirm() or prompt()", () => {
    const bad = files.filter((f) => /\b(window\.)?(alert|confirm|prompt)\(/.test(readFileSync(f, "utf8")));
    expect(bad).toEqual([]);
  });

  it("every <form> with a required field checks it itself (noValidate)", () => {
    const bad: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/<form\b[^>]*>([\s\S]*?)<\/form>/g)) {
        if (/\brequired\b/.test(m[1]) && !/noValidate/.test(m[0])) bad.push(f);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe("dictionary is plain data", () => {
  it("holds no functions, so it can be handed to client components", async () => {
    const { t } = await import("@/lib/i18n");
    const fns: string[] = [];
    const walk = (o: unknown, path: string) => {
      if (typeof o === "function") fns.push(path);
      else if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) walk(v, `${path}.${k}`);
    };
    walk(t("ar"), "ar"); walk(t("en"), "en");
    expect(fns).toEqual([]);
  });
});
