import { z } from "zod";

export const chatRequestSchema = z.object({
  clientKey: z.string().regex(/^[A-Za-z0-9-]{8,80}$/),
  text: z.string().trim().min(1).max(4000),
});
export type ChatRequest = z.infer<typeof chatRequestSchema>;

export type Command =
  | { type: "note"; content: string }
  | { type: "help" }
  | { type: "later"; feature: "tasks" | "opportunities" };

const NOTE = /^(?:سج[ّ]?ل|اكتب|احفظ)\s+(?:معلومة|ملاحظة|المعلومة دي|دي)\s*[:：\-–]?\s*([\s\S]+)$/u;
const NOTE_EN = /^(?:note|save note)\s*[:\-–]\s*([\s\S]+)$/i;

/** Exact, safe commands handled without any AI call. */
export function parseCommand(input: string): Command | null {
  const text = input.trim();
  const note = text.match(NOTE) ?? text.match(NOTE_EN);
  const content = note?.[1].replace(/^[\s:：\-–]+/u, "").trim();
  if (content) return { type: "note", content };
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
