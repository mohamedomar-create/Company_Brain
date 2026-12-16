/**
 * Cairo calendar dates (YYYY-MM-DD strings) and Egyptian Arabic / English date phrases.
 * Pure functions: "today" is always passed in, so tests are deterministic.
 */

export const CAIRO_TZ = "Africa/Cairo";

/** Today's date in Cairo as YYYY-MM-DD. */
export function cairoToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: CAIRO_TZ, year: "numeric", month: "2-digit", day: "2-digit" })
    .format(now);
}

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const weekdayOf = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay(); // 0 = Sunday

/** Absolute date for confirmations, e.g. "الخميس ٢٤ ديسمبر ٢٠٢٦" / "Thu, 24 Dec 2026". */
export function formatDay(iso: string, lang: "ar" | "en"): string {
  return new Intl.DateTimeFormat(lang === "ar" ? "ar-EG" : "en-GB", {
    timeZone: "UTC", weekday: lang === "ar" ? "long" : "short", day: "numeric", month: "long", year: "numeric",
  }).format(new Date(`${iso}T12:00:00Z`));
}

/** Arabic/Persian digits → ASCII, alef/ya/ta-marbuta variants unified (for matching only). */
export function normalizeForMatch(text: string): string {
  return text
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0))
    .toLowerCase();
}

const WEEKDAYS: [RegExp, number][] = [
  [/الاحد|sunday|sun/, 0],
  [/الاتنين|الاثنين|monday|mon/, 1],
  [/التلات|الثلاث|tuesday|tue/, 2],
  [/الاربع|wednesday|wed/, 3],
  [/الخميس|thursday|thu/, 4],
  [/الجمعه|friday|fri/, 5],
  [/السبت|saturday|sat/, 6],
];

export type DateFound =
  | { kind: "date"; date: string; phrase: string }
  | { kind: "ambiguous"; options: string[]; phrase: string };

/**
 * Finds one date phrase in the text. Weekday names mean the next such day; naming today's
 * weekday is ambiguous (today or next week) and must be confirmed. Returns the original phrase
 * so it can be removed from a task title. Null when there is no date.
 */
export function findDate(text: string, today: string): DateFound | null {
  const src = text;
  const norm = normalizeForMatch(text);
  const at = (re: RegExp) => {
    const m = norm.match(re);
    if (!m || m.index === undefined) return null;
    // normalizeForMatch only removes marks, so map back by re-finding the span in the original.
    return { start: m.index, text: m[0] };
  };
  const original = (start: number, matched: string) => sliceOriginal(src, norm, start, matched.length);

  // Explicit day/month[/year]: 24/12, 24-12-2026
  const explicit = at(/(?<![\d/])(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?(?![\d/])/);
  if (explicit) {
    const [d, mth, y] = explicit.text.split(/[/-]/).map(Number);
    if (d >= 1 && d <= 31 && mth >= 1 && mth <= 12) {
      let year = y || Number(today.slice(0, 4));
      let iso = `${year}-${String(mth).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      if (!y && iso < today) { year += 1; iso = `${year}-${iso.slice(5)}`; }
      if (!isNaN(new Date(`${iso}T12:00:00Z`).getTime()) && new Date(`${iso}T12:00:00Z`).toISOString().startsWith(iso))
        return { kind: "date", date: iso, phrase: original(explicit.start, explicit.text) };
    }
  }

  const rel: [RegExp, number][] = [
    [/بعد بكر[هاة]|بعد بكره|day after tomorrow/, 2],
    [/(?<![\p{L}])(?:بكر[هاا]|بكره|بكرا|غدا|tomorrow)(?![\p{L}])/u, 1],
    [/(?<![\p{L}])(?:النهارد[هه]|النهارده|اليوم|today)(?![\p{L}])/u, 0],
  ];
  for (const [re, days] of rel) {
    const m = at(re);
    if (m) return { kind: "date", date: addDays(today, days), phrase: original(m.start, m.text) };
  }

  for (const [re, wd] of WEEKDAYS) {
    const m = at(new RegExp(`(?<![\\p{L}])(?:يوم )?(?:${re.source})(?![\\p{L}])`, "u"));
    if (!m) continue;
    const diff = (wd - weekdayOf(today) + 7) % 7;
    const phrase = original(m.start, m.text);
    if (diff === 0) return { kind: "ambiguous", options: [today, addDays(today, 7)], phrase };
    return { kind: "date", date: addDays(today, diff), phrase };
  }
  return null;
}

/** Map a span of the normalized text back to the original (normalization only drops marks). */
function sliceOriginal(original: string, norm: string, start: number, length: number): string {
  // Walk both strings: characters removed by normalization are diacritics/tatweel only.
  const dropped = /[\u064B-\u065F\u0670\u0640]/;
  let i = 0; let j = 0; let from = -1;
  while (i < original.length && j <= start + length) {
    if (j === start && from < 0) from = i;
    if (dropped.test(original[i])) { i++; continue; }
    if (j === start + length) break;
    i++; j++;
  }
  return original.slice(from < 0 ? 0 : from, i).trim();
}

/** Remove a phrase (and a leading "يوم"/"on") from a title and tidy spaces. */
export function withoutPhrase(text: string, phrase: string): string {
  return text.replace(phrase, " ").replace(/\s+(?:يوم|on)\s*$/u, "").replace(/\s{2,}/g, " ").trim()
    .replace(/[\s،,.:-]+$/u, "");
}
