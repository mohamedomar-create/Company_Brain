import { normalizeForMatch } from "@/lib/domain/dates";
import { OPEN_STAGES, type Stage } from "@/lib/domain/work";
import { mentioned } from "@/lib/work/ground";
import type { DEntry, DNote, DOpp, DTask } from "./build";

/**
 * Product lines: every opportunity is placed under one product, whoever recorded it.
 *   1. the product linked to it, else
 *   2. a directory product whose name or other name appears in its description, else
 *   3. an automatic group: a meaningful word that appears in at least two opportunities' descriptions
 *      (e.g. four people each typed "bipap" → one BiPAP pipeline).
 * Customer names, quantities and filler words ("أجهزة", "عرض سعر", "units"…) never form a group.
 */

export type LineOpp = DOpp & { account?: { name: string } | null; product?: { name: string } | null };
export type ProductLine = {
  key: string;
  label: string;
  source: "product" | "auto";
  productId: string | null;
  opps: LineOpp[];
  tasks: DTask[];
  notes: DNote[];
  stages: { stage: Stage; count: number }[];
  open: number;
  won: number;
  lost: number;
  quantity: number;          // sum over open opportunities that have one
  money: Record<string, number>; // open value per currency
  unpriced: number;          // open opportunities without a value
  people: string[];          // owner ids
  customers: string[];       // account ids
};

const STOP = new Set([
  // Arabic filler (normalized: ة→ه, ى→ي, أ/إ/آ→ا)
  "جهاز", "اجهزه", "جهازين", "اجهزت", "قطعه", "قطع", "وحده", "وحدات", "عدد", "مستشفي", "مستشفيات", "عياده", "عيادات", "مركز",
  "طلب", "طلبات", "عرض", "عروض", "سعر", "اسعار", "عايز", "عايزين", "محتاج", "محتاجين", "فرصه", "فرص", "توريد", "شراء",
  "بتاع", "بتوع", "تاني", "جديد", "جديده", "ماكينه", "ماكينات", "قسم", "اقسام", "مع", "من", "في", "علي", "عن", "الي", "او",
  "هما", "هو", "هي", "ده", "دي", "دول", "كده", "كمان", "لسه", "بس", "كل", "حوالي", "تقريبا", "جنيه", "دولار", "يورو", "نوع",
  // English filler
  "the", "and", "for", "with", "from", "units", "unit", "pcs", "piece", "pieces", "device", "devices", "machine", "machines",
  "hospital", "clinic", "center", "quote", "quotation", "order", "need", "needs", "new", "egp", "usd", "eur", "set", "sets",
]);

const PREFIX = /^(وال|بال|فال|كال|لل|ال)(?=\p{L}{3,})/u;

/** Meaningful words of a description, normalized; customer-name words removed. */
export function keywords(text: string, exclude: Set<string> = new Set()): string[] {
  const words = normalizeForMatch(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean)
    .map((w) => w.replace(PREFIX, ""));
  return [...new Set(words.filter((w) =>
    !/\p{N}/u.test(w) && w.length >= 3 && !STOP.has(w) && !exclude.has(w)))];
}

/** How a word was most often written, for the label ("bipap" stays as the team typed it). */
function display(word: string, texts: string[]): string {
  const seen = new Map<string, number>();
  for (const t of texts) {
    for (const raw of t.split(/[^\p{L}\p{N}]+/u)) {
      if (raw && normalizeForMatch(raw).replace(PREFIX, "") === word) seen.set(raw, (seen.get(raw) ?? 0) + 1);
    }
  }
  const best = [...seen.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? word;
  return /^[a-z]{2,6}$/.test(best) ? best.toUpperCase() : best; // short Latin model names read better in capitals
}

export function productLines(input: {
  opps: LineOpp[]; products: DEntry[]; accounts: DEntry[]; tasks: DTask[]; notes: DNote[]; minShared?: number;
}): ProductLine[] {
  const { opps, products, accounts, tasks, notes } = input;
  const minShared = input.minShared ?? 2;
  const groups = new Map<string, { label: string; source: "product" | "auto"; productId: string | null; opps: LineOpp[]; words: string[] }>();
  const add = (key: string, init: () => { label: string; source: "product" | "auto"; productId: string | null; words: string[] }, o: LineOpp) => {
    if (!groups.has(key)) groups.set(key, { ...init(), opps: [] });
    groups.get(key)!.opps.push(o);
  };
  const productNames = (p: DEntry) => [p.name, ...(p.aliases ?? [])];

  // 1–2: directory products
  const rest: LineOpp[] = [];
  for (const o of opps) {
    const p = (o.product_id && products.find((x) => x.id === o.product_id))
      || products.find((x) => productNames(x).some((n) => mentioned(n, o.description)));
    if (p) add(`p:${p.id}`, () => ({ label: p.name, source: "product", productId: p.id, words: productNames(p) }), o);
    else rest.push(o);
  }

  // 3: automatic groups from shared words
  const accountWords = new Map(accounts.map((a) => [a.id, new Set([a.name, ...(a.aliases ?? [])].flatMap((n) => keywords(n)))]));
  const words = new Map(rest.map((o) => [o.id, keywords(o.description, accountWords.get(o.account_id))]));
  const df = new Map<string, number>();
  for (const ws of words.values()) for (const w of ws) df.set(w, (df.get(w) ?? 0) + 1);
  for (const o of rest) {
    const best = words.get(o.id)!.filter((w) => (df.get(w) ?? 0) >= minShared)
      .sort((a, b) => df.get(b)! - df.get(a)! || b.length - a.length || a.localeCompare(b))[0];
    if (best) add(`w:${best}`, () => ({ label: display(best, rest.map((x) => x.description)), source: "auto", productId: null, words: [best] }), o);
  }

  return [...groups.entries()].map(([key, g]) => {
    const ids = new Set(g.opps.map((o) => o.id));
    const open = g.opps.filter((o) => o.stage !== "won" && o.stage !== "lost");
    const money: Record<string, number> = {};
    for (const o of open) if (o.value != null && o.currency) money[o.currency] = (money[o.currency] ?? 0) + Number(o.value);
    return {
      key, label: g.label, source: g.source, productId: g.productId, opps: g.opps,
      tasks: tasks.filter((t) => t.opportunity_id && ids.has(t.opportunity_id) && ["pending_ack", "open", "in_progress"].includes(t.status)),
      notes: notes.filter((n) => g.words.some((w) => mentioned(w, `${n.title}\n${n.content}`))),
      stages: OPEN_STAGES.map((stage) => ({ stage, count: open.filter((o) => o.stage === stage).length })),
      open: open.length,
      won: g.opps.filter((o) => o.stage === "won").length,
      lost: g.opps.filter((o) => o.stage === "lost").length,
      quantity: open.reduce((n, o) => n + (o.quantity ?? 0), 0),
      money,
      unpriced: open.filter((o) => o.value == null).length,
      people: [...new Set(g.opps.map((o) => o.owner_id))],
      customers: [...new Set(g.opps.map((o) => o.account_id))],
    };
  }).sort((a, b) => b.open - a.open || b.opps.length - a.opps.length || a.label.localeCompare(b.label));
}
