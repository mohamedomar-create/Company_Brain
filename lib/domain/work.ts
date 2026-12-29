import { normalizeForMatch } from "./dates";

/** Work commands understood without any AI call. */
export type WorkCommand =
  | { type: "opportunity"; body: string }
  | { type: "task"; body: string; assignee?: string }
  | { type: "list"; list: WorkList }
  /** Phase 5: a small fixed request: order, service, collection promise, idea. */
  | { type: "request"; kind: RequestKind; body: string }
  /** Phase 5: «قبلت المهمة»: the assignee accepts a task given to them. */
  | { type: "accept" }
  /** «مش ٤٥ يوم، هي ٣٠»: a number the user just said or saw is wrong. Numbers as Latin digit strings. */
  | { type: "correct"; from: string; to: string };

const OPP = /^(?:فرص[ةه]|opportunity|opp)\s*[:：\-–]+\s*([\s\S]+)$/iu;
const TASK = /^(?:مهم[ةه]|task|todo)\s*[:：\-–]+\s*([\s\S]+)$/iu;
const REMIND = /^(?:فك[ّ]?رني|ذك[ّ]?رني|remind me(?:\s+to)?)\s+([\s\S]+)$/iu;
// «مهمة لأحمد: …», «مهمه لـ سارة: …», «task for Ahmed: …»
const TASK_FOR = /^(?:مهم[ةه]|task|todo)\s+(?:لـ\s*|ل(?=\S)|for\s+)([^:：\n]{1,40}?)\s*[:：]+\s*([\s\S]+)$/iu;
const REQUESTS: [RequestKind, RegExp][] = [
  ["service", /^(?:طلب\s+صيان[ةه]|صيان[ةه]|service(?:\s+request)?)\s*[:：\-–]+\s*([\s\S]+)$/iu],
  ["order", /^(?:طلب(?:\s+توريد)?|order)\s*[:：\-–]+\s*([\s\S]+)$/iu],
  ["collection", /^(?:تحصيل|collection)\s*[:：\-–]+\s*([\s\S]+)$/iu],
  ["idea", /^(?:فكر[ةه]|idea)\s*[:：\-–]+\s*([\s\S]+)$/iu],
];
const ACCEPT = /^(?:قبلت|استلمت|accept(?:ed)?)(?:\s+(?:المهم[ةه]|المهام|the\s+task|task))?\s*[.!]*$/iu;
// A customer's promise to pay: «العميل وعد يحول ٣٠٠ ألف الأحد», «promised to pay 50k on Sunday».
const PROMISE = /(?:وعد(?:ت|نا)?\s+(?:إن[ّ]?ه\s+|ان[ّ]?ه\s+)?(?:ي|ت|هي)?(?:حول|دفع|سدد)|(?:^|\s)(?:هيحول|هيدفع|هيسدد|هتحول|هتدفع)|promised\s+to\s+(?:pay|transfer)|will\s+(?:pay|transfer))/iu;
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


export type RequestKind = "order" | "service" | "collection" | "idea";

export function parseWorkCommand(input: string): WorkCommand | null {
  const text = input.trim();
  const opp = text.match(OPP);
  if (opp?.[1].trim()) return { type: "opportunity", body: opp[1].trim() };
  const forWho = text.match(TASK_FOR);
  if (forWho?.[2].trim()) {
    const who = forWho[1].trim();
    // «مهمة لنفسي» / «task for me» is a task for the sender.
    if (/^(?:نفسي|ي|me|myself)$/iu.test(who)) return { type: "task", body: forWho[2].trim() };
    return { type: "task", body: forWho[2].trim(), assignee: who };
  }
  for (const [kind, re] of REQUESTS) {
    const m = text.match(re);
    if (m?.[1].trim()) return { type: "request", kind, body: m[1].trim() };
  }
  if (ACCEPT.test(text)) return { type: "accept" };
  if (PROMISE.test(text) && promisedAmount(text)) return { type: "request", kind: "collection", body: text };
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
 * The amount of a promise to pay. With no currency named, a promised sum is in pounds (EGP):
 * «وعد يحول ٣٠٠ ألف» = 300,000 EGP. Only a number with «ألف/مليون», or right after the verb, counts.
 */
export function promisedAmount(text: string): Money | null {
  const money = parseMoney(text);
  if (money) return money;
  const t = normalizeForMatch(text).replace(/٫/g, ".").replace(/٬/g, ",");
  const m = t.match(/(\d[\d,]*(?:\.\d+)?)\s*(الف|مليون|k|m)(?![\p{L}])/u)
    ?? t.match(/(?:يحول|يدفع|يسدد|تحول|تدفع|هيحول|هيدفع|pay|transfer)\s+(\d[\d,]*(?:\.\d+)?)()(?![\d\p{L}])/u);
  if (!m) return null;
  let value = Number(m[1].replace(/,/g, ""));
  if (m[2] === "الف" || m[2] === "k") value *= 1000;
  if (m[2] === "مليون" || m[2] === "m") value *= 1_000_000;
  return isFinite(value) && value > 0 ? { value, currency: "EGP" } : null;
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

// ───────────── Phase 5: people and requests ─────────────

export type Person = { user_id: string; display_name: string };

/**
 * Members a name in a message can mean: the exact full name wins; otherwise everyone whose name
 * starts with it or has it as one of its words («أحمد» → «أحمد سمير», «Ahmed Ali»). Case, hamza
 * and ة/ه don't matter.
 */
export function matchPeople<T extends Person>(people: T[], name: string): T[] {
  const q = normalizeForMatch(name).replace(/^(?:م\/|مستر\s|استاذ\s|د\/|dr\.?\s|mr\.?\s|ms\.?\s)\s*/u, "").trim();
  if (!q) return [];
  const norm = (p: T) => normalizeForMatch(p.display_name).trim();
  const exact = people.filter((p) => norm(p) === q);
  if (exact.length) return exact;
  return people.filter((p) => {
    const n = norm(p);
    return n.startsWith(`${q} `) || n.split(/[\s._-]+/u).includes(q) || n.startsWith(q);
  });
}

export const REQUEST_KINDS: RequestKind[] = ["order", "service", "collection", "idea"];
export type RequestStatus = "draft" | "submitted" | "assigned" | "in_progress" | "completed" | "rejected";
export type RequestAction = "assign" | "start" | "complete" | "reject";

/** Request buttons for the viewer (mirrors request_action). */
export function requestActions(status: RequestStatus, viewer: { isOwner: boolean; isAdmin: boolean }): RequestAction[] {
  if (status === "completed" || status === "rejected") return [];
  const out: RequestAction[] = [];
  if (viewer.isAdmin && (status === "draft" || status === "submitted" || status === "assigned")) out.push("assign");
  if (viewer.isOwner && status === "assigned") out.push("start");
  if (viewer.isOwner && (status === "assigned" || status === "in_progress")) out.push("complete");
  if (viewer.isOwner || viewer.isAdmin) out.push("reject");
  return out;
}

/** A serial number written in a service request: «سيريال SN-123», «serial: AB12». */
export function serialIn(text: string): string | null {
  const m = text.match(/(?:serial|s\/n|سيريال|رقم\s+(?:مسلسل|سيريال))\s*[:#]?\s*([A-Za-z0-9][A-Za-z0-9\-/]{2,39})/iu);
  return m ? m[1] : null;
}
