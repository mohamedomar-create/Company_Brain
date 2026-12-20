import { normalizeForMatch } from "@/lib/domain/dates";

export type DirEntry = { id: string; name: string; aliases: string[] | null; active: boolean; location?: string | null };

/** Item 25: one search box for customers and products. Matches the name, any alias or the place, ignoring
 *  hamza/ta-marbuta/diacritic spelling differences and Arabic vs Latin digits. Archived entries are kept apart
 *  so the main list only shows what people can still pick. */
const fold = (s: string) => normalizeForMatch(s).replace(/ؤ/g, "و").replace(/ئ/g, "ي").replace(/\s+/g, " ");

export function splitDirectory<T extends DirEntry>(entries: T[], q: string): { active: T[]; archived: T[] } {
  const needle = fold(q.trim());
  const hit = (e: T) => !needle || [e.name, ...(e.aliases ?? []), e.location ?? ""]
    .some((s) => fold(s).includes(needle));
  const found = entries.filter(hit);
  return { active: found.filter((e) => e.active), archived: found.filter((e) => !e.active) };
}
