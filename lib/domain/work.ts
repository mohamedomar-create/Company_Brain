import { normalizeForMatch } from "./dates";

/** Work commands understood without any AI call. */
export type WorkCommand =
  | { type: "opportunity"; body: string }
  | { type: "task"; body: string }
  | { type: "list"; list: WorkList }
  /** «مش ٤٥ يوم، هي ٣٠»: a number the user just said or saw is wrong. Numbers as Latin digit strings. */
  | { type: "correct"; from: string; to: string };

const OPP = /^(?:فرص[ةه]|opportunity|opp)\s*[:：\-–]+\s*([\s\S]+)$/iu;
const TASK = /^(?:مهم[ةه]|task|todo)\s*[:：\-–]+\s*([\s\S]+)$/iu;
const REMIND = /^(?:فك[ّ]?رني|ذك[ّ]?رني|remind me(?:\s+to)?)\s+([\s\S]+)$/iu;
// A whole number (never part of a longer one), optionally with a decimal part.
const NUM = "[\\d٠-٩]+(?:[.٫][\\d٠-٩]+)?(?![\\d٠-٩])";
const CORRECT_HEAD = new RegExp(`^(?:لا[،,]?\\s+)?مش\\s+(${NUM})`, "u");
const CORRECT_HEAD_EN = new RegExp(`^(?:no[,.]?\\s+)?not\\s+(${NUM})`, "iu");
const FIRST_NUM = new RegExp(`(?<![\\d٠-٩.٫])(${NUM})`, "u");

/** Latin digits, "." as decimal point: "٤٥" → "45", "١٫٥" → "1.5". */
export function normalNumber(s: string): string {
  return s.replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace("٫", ".");
}

function parseCorrection(text: string): { from: string; to: string } | null {
  const head = text.match(CORRECT_HEAD) ?? text.match(CORRECT_HEAD_EN);
  if (!head) return null;
  const rest = text.slice(head[0].length);
  const m = rest.match(FIRST_NUM);
  if (!m || m.index === undefined) return null;
  // The new number comes soon after the old one: at most 6 words in between.
  if (rest.slice(0, m.index).trim().split(/\s+/).filter(Boolean).length > 6) return null;
  const from = normalNumber(head[1]);
  const to = normalNumber(m[1]);
  return Number(from) > 0 && Number(to) > 0 && Number(from) !== Number(to) ? { from, to } : null;
}

/** "today" = what is due today (and anything overdue, said apart), not every open task (item 19). */
export type WorkList = "my_tasks" | "today" | "my_opportunities" | "overdue";
const LISTS: Record<string, WorkList> = {
  "مهامي": "my_tasks", "مهامي المفتوحه": "my_tasks", "my tasks": "my_tasks", "my open tasks": "my_tasks",
  "مهامي النهارده": "today", "مهامي النهارده ايه": "today", "مهام النهارده": "today", "مهامي اليوم": "today",
  "my tasks today": "today", "today's tasks": "today", "todays tasks": "today",
  "فرصي": "my_opportunities", "فرصي المفتوحه": "my_opportunities", "my opportunities": "my_opportunities",
  "my open opportunities": "my_opportunities",
  "مين عنده مهام متاخره": "overdue", "المهام المتاخره": "overdue", "مهام متاخره": "overdue",
  "مهامي المتاخره": "overdue", "overdue tasks": "overdue", "who has overdue tasks": "overdue",
};


export function parseWorkCommand(input: string): WorkCommand | null {
  const text = input.trim();
  const opp = text.match(OPP);
  if (opp?.[1].trim()) return { type: "opportunity", body: opp[1].trim() };
  const task = text.match(TASK) ?? text.match(REMIND);
  if (task?.[1].trim()) return { type: "task", body: task[1].trim() };
  const fix = parseCorrection(text);
  if (fix) return { type: "correct", ...fix };
  const plain = normalizeForMatch(text).replace(/[؟?!.\s]+$/u, "").replace(/\s+/g, " ");
  const list = LISTS[plain];
  return list ? { type: "list", list } : null;
}

/** "١٠ أجهزة", "10 units", "x10" → 10. Only numbers next to a unit word count. */
export function parseQuantity(text: string): number | null {
  const t = normalizeForMatch(text);
  const m = t.match(/(\d{1,6})\s*(?:جهاز|اجهز[ةه]|وحد[ةه]|وحدات|قطع[ةه]?|عبو[ةه]|علب[ةه]?|units?|pcs|pieces|devices?)(?![\p{L}])/u)
    ?? t.match(/(?:^|\s)x\s?(\d{1,6})(?!\d)/);
  const n = m ? Number(m[1]) : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
}

export type Money = { value: number; currency: "EGP" | "USD" | "EUR" };

/** "٣٠٠ ألف جنيه", "200k EGP", "$2,000". A number without an explicit currency is not money. */
export function parseMoney(text: string): Money | null {
  const t = normalizeForMatch(text).replace(/٫/g, ".").replace(/٬/g, ",");
  const cur = "(جنيه|ج\\.م|egp|le|دولار|usd|\\$|يورو|eur|€)";
  const num = "(\\d[\\d,]*(?:\\.\\d+)?)\\s*(الف|k|مليون|m)?";
  const m = t.match(new RegExp(`${num}\\s*${cur}`, "u")) ?? t.match(new RegExp(`${cur}\\s*${num}`, "u"));
  if (!m) return null;
  const [n, mult, c] = /\d/.test(m[1]) ? [m[1], m[2], m[3]] : [m[2], m[3], m[1]];
  let value = Number(n.replace(/,/g, ""));
  if (!isFinite(value)) return null;
  if (mult === "الف" || mult === "k") value *= 1000;
  if (mult === "مليون" || mult === "m") value *= 1_000_000;
  const currency = /دولار|usd|\$/.test(c) ? "USD" : /يورو|eur|€/.test(c) ? "EUR" : "EGP";
  return { value, currency };
}

/**
 * Split "<opportunity> و<follow-up> <date>" into the opportunity text and the follow-up title.
 * Only splits when the clause after "و" / "،" contains the date phrase; otherwise no follow-up text.
 */
export function splitFollowUp(body: string, datePhrase: string | null): { main: string; followUp: string | null } {
  if (!datePhrase) return { main: body, followUp: null };
  const clean = (f: string) => f.replace(datePhrase, " ").replace(/\s+(?:يوم|on)\s*$/u, "").replace(/\s{2,}/g, " ").trim();
  // 1. Clear separators: "،", ",", " and ".
  const parts = body.split(/\s*[،,]\s*|\s+and\s+/u);
  const idx = parts.findIndex((p, i) => i > 0 && p.includes(datePhrase));
  if (idx >= 1) {
    const follow = clean(parts[idx]).replace(/^و\s*/u, "");
    return { main: parts.filter((_, i) => i !== idx).join("، ").trim(), followUp: follow || null };
  }
  // 2. A joining "و" (also the first letter of names like «وادي النيل»): split at the last one whose clause holds
  //    the date, only when what stays has 3+ words and the clause carries no numbers (quantity/price stay in main).
  const m = [...body.matchAll(/\s+و(?=\S)/gu)].reverse()
    .find((x) => body.slice(x.index!).includes(datePhrase) && body.slice(0, x.index!).trim().split(/\s+/).length >= 3
      && !/[\d٠-٩]/u.test(clean(body.slice(x.index! + x[0].length))));
  if (!m) return { main: body, followUp: null };
  const follow = clean(body.slice(m.index! + m[0].length));
  return follow ? { main: body.slice(0, m.index!).trim(), followUp: follow } : { main: body, followUp: null };
}

// ───────────── state rules (mirrors the SQL functions; used for buttons and tests) ─────────────

export const OPEN_STAGES = ["identified", "qualified", "quotation", "negotiation"] as const;
export const STAGES = [...OPEN_STAGES, "won", "lost"] as const;
export type Stage = (typeof STAGES)[number];
export type TaskStatus = "pending_ack" | "open" | "in_progress" | "done" | "cancelled";
export type TaskAction = "acknowledge" | "start" | "complete" | "cancel";

/** Stage moves offered in the UI. Backward moves need a reason, closing needs an outcome. */
export function stageMoves(stage: Stage): { to: Stage; needs: "none" | "reason" | "outcome" }[] {
  if (stage === "won" || stage === "lost") return [];
  const i = OPEN_STAGES.indexOf(stage);
  return [
    ...OPEN_STAGES.filter((s) => s !== stage).map((s) => ({ to: s, needs: (OPEN_STAGES.indexOf(s) < i ? "reason" : "none") as "none" | "reason" })),
    { to: "won" as Stage, needs: "outcome" as const },
    { to: "lost" as Stage, needs: "outcome" as const },
  ];
}

/** Task buttons for the viewer. */
export function taskActions(status: TaskStatus, viewer: { isAssignee: boolean; isCreator: boolean; canManage: boolean }): TaskAction[] {
  if (status === "done" || status === "cancelled") return [];
  const out: TaskAction[] = [];
  if (viewer.isAssignee && status === "pending_ack") out.push("acknowledge");
  if (viewer.isAssignee && status === "open") out.push("start");
  if (viewer.isAssignee && (status === "open" || status === "in_progress")) out.push("complete");
  if (viewer.isCreator || (viewer.canManage && !viewer.isAssignee)) out.push("cancel");
  return out;
}
