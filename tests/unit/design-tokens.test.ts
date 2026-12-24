import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Phase 4 "design system first": app/tokens.css is the only place with raw colours, sizes and durations.
const ROOT = join(__dirname, "..", "..");
const TOKENS = "app/tokens.css";
const walk = (dir: string, ext: RegExp, out: string[] = []): string[] => {
  for (const f of readdirSync(join(ROOT, dir))) {
    const rel = `${dir}/${f}`;
    if (statSync(join(ROOT, rel)).isDirectory()) walk(rel, ext, out);
    else if (ext.test(f)) out.push(rel);
  }
  return out;
};
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const css = [...walk("app", /\.css$/), ...walk("components", /\.css$/)].filter((f) => f !== TOKENS);
const tsx = [...walk("app", /\.tsx?$/), ...walk("components", /\.tsx?$/)];
/** Comments out, and media-query conditions out (custom properties cannot be used there). */
const body = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@media[^{]*\{/g, "@media{");

describe("design tokens", () => {
  it("no raw colours outside tokens.css", () => {
    const bad = css.flatMap((f) => (body(read(f)).match(/#[0-9a-f]{3,8}\b|\b(rgba?|hsla?)\(/gi) ?? []).map((m) => `${f}: ${m}`));
    expect(bad).toEqual([]);
  });

  it("no raw px sizes or durations outside tokens.css (media queries excepted)", () => {
    const bad = css.flatMap((f) => (body(read(f)).match(/(?<![\w-])\d*\.?\d+(px|ms|s)\b/g) ?? [])
      .filter((m) => !/^0(px|s|ms)?$/.test(m)).map((m) => `${f}: ${m}`));
    expect(bad).toEqual([]);
  });

  it("every var(--x) used is defined", () => {
    const tokens = read(TOKENS);
    const defined = new Set([...tokens.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
    // Custom properties set on purpose elsewhere: next/font's family and per-element values passed from TSX.
    for (const f of [...css, ...tsx]) for (const m of read(f).matchAll(/["']?(--[\w-]+)["']?\s*:/g)) defined.add(m[1]);
    defined.add("--font-plex");
    const used = [...css, ...tsx].flatMap((f) => [...read(f).matchAll(/var\((--[\w-]+)/g)].map((m) => `${f}: ${m[1]}`));
    expect(used.filter((u) => !defined.has(u.split(": ")[1]))).toEqual([]);
  });

  it("inline styles only pass CSS custom properties (no hard-coded look in components)", () => {
    const bad: string[] = [];
    for (const f of tsx) {
      for (const m of read(f).matchAll(/style=\{\{([\s\S]*?)\}\}/g)) {
        const keys = [...m[1].matchAll(/(?:^|,)\s*(["']?[\w-]+["']?)\s*:/g)].map((k) => k[1].replace(/["']/g, ""));
        for (const k of keys) if (!k.startsWith("--")) bad.push(`${f}: ${k}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("status and text colours meet WCAG AA in light and dark", () => {
    const tokens = read(TOKENS);
    const pair = (name: string): [string, string] => {
      const m = tokens.match(new RegExp(`${name}:\\s*light-dark\\((#[0-9a-f]{6}),\\s*(#[0-9a-f]{6})\\)`, "i"));
      if (!m) throw new Error(`token ${name} not found`);
      return [m[1], m[2]];
    };
    const lum = (hex: string) => {
      const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const checks: [string, string][] = [
      ["--ink", "--canvas"], ["--ink", "--surface"], ["--ink-2", "--canvas"], ["--ink-2", "--surface"],
      ["--brand-ink", "--surface"], ["--brand-ink", "--brand-soft"],
      ["--draft", "--draft-soft"], ["--published", "--published-soft"], ["--confirmed", "--confirmed-soft"],
      ["--archived", "--archived-soft"], ["--overdue", "--overdue-soft"],
    ];
    const low: string[] = [];
    for (const [fg, bg] of checks) {
      for (const mode of [0, 1]) {
        const r = ratio(pair(fg)[mode], pair(bg)[mode]);
        if (r < 4.5) low.push(`${fg} on ${bg} (${mode ? "dark" : "light"}): ${r.toFixed(2)}`);
      }
    }
    for (const mode of [0, 1]) {
      const r = ratio("#ffffff", pair("--brand")[mode]);
      if (r < 4.5) low.push(`white on --brand (${mode ? "dark" : "light"}): ${r.toFixed(2)}`);
    }
    expect(low).toEqual([]);
  });
});
