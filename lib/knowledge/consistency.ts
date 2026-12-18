/** Checks that a note's title says the same thing as its text (no number in the title the text lacks). */
const DIGITS: Record<string, string> = {
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4", "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
};
const NUMBER = /\d+(?:[.,٫٬]\d+)*/g;

/** Numbers in a text, with Arabic-Indic digits turned Latin, thousands separators dropped, ٫ as decimal point. */
export function numbersIn(text: string): string[] {
  const latin = text.replace(/[٠-٩۰-۹]/g, (c) => DIGITS[c]);
  return (latin.match(NUMBER) ?? []).map((n) =>
    n.replace(/[,٬](?=\d{3}(?:\D|$))/g, "").replace(/[٫,]/g, ".").replace(/\.$/, ""),
  );
}

/** Numbers in the title that the text does not contain. Empty means consistent. */
export function titleMismatch(title: string, content: string): string[] {
  const shortened = title.trimEnd().endsWith("…");
  const titleNums = numbersIn(shortened ? title.replace(/\d[\d.,٫٬]*\s*…\s*$/u, "…") : title);
  const textNums = new Set(numbersIn(content));
  return [...new Set(titleNums.filter((n) => !textNums.has(n)))];
}
