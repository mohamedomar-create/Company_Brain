/**
 * Form input helpers shared by server actions (Phase 2, items 11–12): dates typed by hand are understood,
 * and a rejected form says which field is wrong and why, never just "the data isn't valid".
 */

/** What went wrong with one field, in words the page can show next to that field's name. */
export type Problem = "required" | "date" | "number" | "too_long" | "invalid";
export type FieldError = { field: string; problem: Problem };

const toLatin = (s: string) =>
  s.replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0));

const valid = (y: number, m: number, d: number) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d && y >= 2000 && y <= 2100;
};
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/**
 * A date from a form: the date picker's YYYY-MM-DD, or one typed by hand as day/month/year (Egyptian order),
 * in Arabic or Latin digits, with / - . or ٫ between. Empty → null. Anything else → "bad".
 */
export function parseDayInput(raw: string | null | undefined): string | null | "bad" {
  const s = toLatin((raw ?? "").trim()).replace(/[٫.\\\s]+/g, "/").replace(/-/g, "/");
  if (!s) return null;
  let m = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  if (m) return valid(+m[1], +m[2], +m[3]) ? iso(+m[1], +m[2], +m[3]) : "bad";
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return valid(+m[3], +m[2], +m[1]) ? iso(+m[3], +m[2], +m[1]) : "bad";
  return "bad";
}

type Issue = { path: PropertyKey[]; code: string; message?: string; minimum?: unknown; maximum?: unknown; origin?: string; input?: unknown };

/** The first field a schema rejected, and the kind of problem, from a zod error's issues. */
export function fieldError(issues: readonly Issue[], dateFields: readonly string[] = []): FieldError {
  const i = issues[0];
  const field = String(i?.path?.[0] ?? "form");
  if (!i) return { field, problem: "invalid" };
  if (dateFields.includes(field)) return { field, problem: "date" };
  if (i.code === "too_small" && i.origin === "string") return { field, problem: "required" };
  if (i.code === "too_big" && i.origin === "string") return { field, problem: "too_long" };
  // zod does not echo the input back by default: a missing value reads "… received undefined".
  if (i.code === "invalid_type" && /received (undefined|null)/.test(i.message ?? "")) return { field, problem: "required" };
  if (["too_small", "too_big", "invalid_type", "not_multiple_of"].includes(i.code)) return { field, problem: "number" };
  return { field, problem: "invalid" };
}

/** The query string a server action redirects with, read back by the page's flash message. */
export const fieldQuery = (e: FieldError) => `error=field&field=${encodeURIComponent(e.field)}&problem=${e.problem}`;
