import { z } from "zod";

export const chatRequestSchema = z.object({
  clientKey: z.string().regex(/^[A-Za-z0-9-]{8,80}$/),
  text: z.string().trim().min(1).max(4000),
});
export type ChatRequest = z.infer<typeof chatRequestSchema>;

export type Command =
  | { type: "note"; content: string }
  | { type: "policy"; content: string }
  | { type: "search"; query: string }
  | { type: "help" }
  | { type: "later"; feature: "tasks" | "opportunities" };

const NOTE = /^(?:سج[ّ]?ل|اكتب|احفظ)\s+(?:معلومة|ملاحظة|المعلومة دي|دي)\s*[:：\-–]?\s*([\s\S]+)$/u;
const NOTE_EN = /^(?:note|save note)\s*[:\-–]\s*([\s\S]+)$/i;
const POLICY = /^(?:سج[ّ]?ل|اكتب|احفظ)\s+(?:سياسة|السياسة دي)\s*[:：\-–]?\s*([\s\S]+)$/u;
const POLICY_EN = /^(?:policy|save policy)\s*[:\-–]\s*([\s\S]+)$/i;
const SEARCH = /^(?:ابحث|إبحث|دور|دوّر|فتش)(?:\s+(?:على|عن|في))?(?:\s*[:：\-–]\s*|\s+)([\s\S]+)$/u;
const SEARCH_EN = /^(?:search|find)(?:\s+for)?(?:\s*[:\-–]\s*|\s+)([\s\S]+)$/i;
const clean = (m: RegExpMatchArray | null) => m?.[1].replace(/^[\s:：\-–]+/u, "").trim() || undefined;

/** Exact, safe commands handled without any AI call. */
export function parseCommand(input: string): Command | null {
  const text = input.trim();
  const policy = clean(text.match(POLICY) ?? text.match(POLICY_EN));
  if (policy) return { type: "policy", content: policy };
  const content = clean(text.match(NOTE) ?? text.match(NOTE_EN));
  if (content) return { type: "note", content };
  const query = clean(text.match(SEARCH) ?? text.match(SEARCH_EN));
  if (query) return { type: "search", query };
  const plain = text.replace(/[؟?!.\s]+$/u, "").toLowerCase();
  if (["مساعدة", "help", "ساعدني"].includes(plain)) return { type: "help" };
  if (["مهامي النهارده", "مهامي النهاردة", "my tasks today"].includes(plain))
    return { type: "later", feature: "tasks" };
  if (["فرصي المفتوحة", "my open opportunities"].includes(plain))
    return { type: "later", feature: "opportunities" };
  return null;
}

/** Short title for a note: first line, max 60 characters, cut on a word boundary. */
export function noteTitle(content: string): string {
  const line = content.split(/\r?\n/)[0].trim();
  if (line.length <= 60) return line;
  const cut = line.slice(0, 60);
  const space = cut.lastIndexOf(" ");
  return (space > 30 ? cut.slice(0, space) : cut) + "…";
}

const QUESTION_START =
  /^(?:إيه|ايه|اية|مين|فين|امتى|إمتى|امتي|ازاي|إزاي|كام|بكام|هل|ليه|لية|انهي|أنهي|what|who|where|when|why|how|which|is|are|do|does|did)(?=\s|$)/iu;
const QUESTION_ANY = /(?:^|\s)(?:إيه|ايه|مين|فين|امتى|إمتى|ازاي|إزاي|كام|ليه|أنهي|انهي)(?=[\s؟?]|$)/u;

/** A message asking for information (searched before any AI call). Statements and notes are not questions. */
export function isQuestion(input: string): boolean {
  const text = input.trim();
  if (!text || text.length > 400) return false;
  return /[؟?]\s*$/u.test(text) || QUESTION_START.test(text) || QUESTION_ANY.test(text);
}
