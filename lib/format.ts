/**
 * One digit system per language (Phase 2, item 9): Arabic-Indic digits (٠-٩) in Arabic, Latin (0-9) in English.
 * Pure and shared by server and browser. Stored text is never changed: this is display only.
 */
export type Lang = "ar" | "en";

const AR = "٠١٢٣٤٥٦٧٨٩";

/**
 * Show every digit of an app-written text in the language's digits. A digit run glued to Latin letters
 * (a model code like "A40" or "V60") is a name, not a number, and is left as written.
 */
export function localDigits(text: string, lang: Lang): string {
  if (lang === "en") {
    return text.replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0));
  }
  // A token with any Latin letter in it (BiPAP2, a UUID, a URL, AI_API_KEY) is a code and stays exactly as written.
  return text.replace(/[A-Za-z0-9_][A-Za-z0-9_\-.,:/@#%]*/g, (tok) => {
    if (/[A-Za-z]/.test(tok)) return tok;
    return tok.replace(/\d/g, (c) => AR[Number(c)]).replace(/(?<=[٠-٩])\.(?=[٠-٩])/g, "٫").replace(/(?<=[٠-٩]),(?=[٠-٩])/g, "٬");
  });
}

const locale = (lang: Lang) => (lang === "ar" ? "ar-EG" : "en-US");
// Formatters are costly to create: one per language/precision, reused (Phase 4: chat renders many at once).
const numberFormats = new Map<string, Intl.NumberFormat>();
const numberFormat = (lang: Lang, max: number) => {
  const k = `${lang}:${max}`;
  if (!numberFormats.has(k)) numberFormats.set(k, new Intl.NumberFormat(locale(lang), { maximumFractionDigits: max }));
  return numberFormats.get(k)!;
};

/** A number in the language's digits ("١٬٢٥٠" / "1,250"). */
export function fmtNumber(n: number, lang: Lang, maxFraction = 2): string {
  return localDigits(numberFormat(lang, maxFraction).format(Number(n)), lang);
}

const AR_MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const AR_DAYS = ["الأحد", "الاتنين", "التلات", "الأربع", "الخميس", "الجمعة", "السبت"];
const EN_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * A calendar date (YYYY-MM-DD, or a timestamp whose Cairo date is wanted) as "١٧ ديسمبر" / "17 Dec".
 * The year is shown only when it is not the current one (or when asked); the weekday only when asked.
 */
export function fmtDate(iso: string, lang: Lang, opts: { weekday?: boolean; year?: boolean; today?: string } = {}): string {
  const day = iso.length > 10 ? cairoDate(iso) : iso;
  const [y, m, d] = day.split("-").map(Number);
  if (!y || !m || !d) return iso;
  const showYear = opts.year ?? (opts.today ? opts.today.slice(0, 4) !== day.slice(0, 4) : false);
  const wd = new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay();
  const parts = lang === "ar"
    ? [opts.weekday ? AR_DAYS[wd] : null, String(d), AR_MONTHS[m - 1], showYear ? String(y) : null]
    : [opts.weekday ? `${EN_DAYS[wd]},` : null, String(d), EN_MONTHS[m - 1], showYear ? String(y) : null];
  return localDigits(parts.filter(Boolean).join(" "), lang);
}

/** Money with its currency, never converted: "١٬٢٥٠ EGP" / "1,250 EGP". */
export const fmtMoney = (v: number, currency: string, lang: Lang) => `${fmtNumber(v, lang)} ${currency}`;

/** The Cairo calendar date of a timestamp. */
const CAIRO_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" });
const CAIRO_TIME = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export function cairoDate(ts: string): string {
  return CAIRO_DAY.format(new Date(ts));
}

/** Cairo clock time of a timestamp: "٣:٠٥ م" / "3:05 PM". */
export function fmtTime(ts: string, lang: Lang): string {
  const parts = CAIRO_TIME.formatToParts(new Date(ts));
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const m = parts.find((p) => p.type === "minute")?.value ?? "00";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const suffix = lang === "ar" ? (h < 12 ? "ص" : "م") : h < 12 ? "AM" : "PM";
  return localDigits(`${h12}:${m} ${suffix}`, lang);
}
