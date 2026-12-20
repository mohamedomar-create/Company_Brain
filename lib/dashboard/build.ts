import { fmtNumber } from "@/lib/format";
import { addDays } from "@/lib/domain/dates";
import { OPEN_STAGES, type Stage } from "@/lib/domain/work";
import { awaitingReview } from "@/lib/knowledge/review";
import { mentioned } from "@/lib/work/ground";

/** Rows as read through RLS (a manager sees their department; an admin sees the workspace). */
export type DTask = { id: string; title: string; due_on: string | null; status: string; version: number;
  assignee_id: string; creator_id: string; opportunity_id: string | null; updated_at: string; done_at: string | null };
export type DOpp = { id: string; description: string; quantity: number | null; value: number | null; currency: string | null;
  stage: Stage; version: number; owner_id: string; account_id: string; product_id: string | null; next_action: string | null;
  next_action_date: string | null; no_next_reason: string | null; updated_at: string; created_at: string };
export type DNote = { id: string; title: string; content: string; kind: string; status: string; author_id: string; created_at: string };
export type DEntry = { id: string; name: string; aliases: string[] | null };
export type DPerson = { user_id: string; display_name: string; department: string | null; active: boolean; is_test?: boolean };

export const STALE_DAYS = 14;
const open = (t: DTask) => t.status === "pending_ack" || t.status === "open" || t.status === "in_progress";
const openOpp = (o: DOpp) => o.stage !== "won" && o.stage !== "lost";

export function facts(input: { today: string; tasks: DTask[]; opps: DOpp[]; notes: DNote[]; review?: DNote[] }) {
  const { today, tasks, opps, notes } = input;
  const staleBefore = addDays(today, -STALE_DAYS);
  const weekAgo = addDays(today, -7);
  const openTasks = tasks.filter(open);
  const overdue = openTasks.filter((t) => t.due_on && t.due_on < today);
  const dueToday = openTasks.filter((t) => t.due_on === today);
  const openOpps = opps.filter(openOpp);
  const stale = openOpps.filter((o) => o.updated_at.slice(0, 10) < staleBefore || (o.next_action_date && o.next_action_date < today));
  const drafts = input.review ?? notes.filter(awaitingReview);
  const newNotes = notes.filter((n) => n.created_at.slice(0, 10) > weekAgo);
  return { openTasks, overdue, dueToday, openOpps, stale, drafts, newNotes };
}

/** Pipeline bars per stage (counts) for open opportunities. Money totals come from SQL (pipeline_summary). */
export function stageCounts(opps: DOpp[]) {
  return OPEN_STAGES.map((stage) => ({ stage, count: opps.filter((o) => o.stage === stage).length }));
}

/** One row per active person: open/overdue tasks, done in the last 7 days, open opportunities, last activity. */
export function teamRows(input: { today: string; people: DPerson[]; tasks: DTask[]; opps: DOpp[] }) {
  const { today, people, tasks, opps } = input;
  const weekAgo = addDays(today, -7);
  return people.filter((p) => p.active).map((p) => {
    const mine = tasks.filter((t) => t.assignee_id === p.user_id);
    const myOpps = opps.filter((o) => o.owner_id === p.user_id);
    const stamps = [...mine.map((t) => t.updated_at), ...myOpps.map((o) => o.updated_at)].sort();
    return {
      id: p.user_id, name: p.display_name,
      open: mine.filter(open).length,
      overdue: mine.filter((t) => open(t) && t.due_on && t.due_on < today).length,
      doneWeek: mine.filter((t) => t.status === "done" && t.done_at && t.done_at.slice(0, 10) > weekAgo).length,
      opps: myOpps.filter(openOpp).length,
      last: stamps.at(-1) ?? null,
    };
  }).sort((a, b) => b.overdue - a.overdue || b.open - a.open || a.name.localeCompare(b.name));
}

/**
 * Everything about one customer (or product) in one place: its opportunities, the tasks linked to them,
 * and the notes that mention its name or one of its other names. Most active first.
 */
export function clusters(input: { entries: DEntry[]; key: "account_id" | "product_id"; opps: DOpp[]; tasks: DTask[]; notes: DNote[] }) {
  const { entries, key, opps, tasks, notes } = input;
  return entries.map((e) => {
    const names = [e.name, ...(e.aliases ?? [])];
    const eOpps = opps.filter((o) => o[key] === e.id);
    const ids = new Set(eOpps.map((o) => o.id));
    const eTasks = tasks.filter((t) => t.opportunity_id && ids.has(t.opportunity_id) && open(t));
    const eNotes = notes.filter((n) => names.some((name) => mentioned(name, `${n.title}\n${n.content}`)));
    return { id: e.id, name: e.name, opps: eOpps, tasks: eTasks, notes: eNotes, weight: eOpps.length * 3 + eTasks.length * 2 + eNotes.length };
  }).filter((c) => c.weight > 0).sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name));
}

/** Weekly activity for the last 8 weeks (oldest first): new opportunities + tasks done + notes saved. */
export function weekly(input: { today: string; tasks: DTask[]; opps: DOpp[]; notes: DNote[] }, weeks = 8) {
  const { today } = input;
  const starts = Array.from({ length: weeks }, (_, i) => addDays(today, -7 * (weeks - 1 - i) - 6));
  const bucket = (day: string | null | undefined) => {
    if (!day) return -1;
    const d = day.slice(0, 10);
    for (let i = weeks - 1; i >= 0; i--) if (d >= starts[i]) return d <= today ? i : -1;
    return -1;
  };
  const counts = Array(weeks).fill(0) as number[];
  for (const o of input.opps) { const b = bucket(o.created_at); if (b >= 0) counts[b]++; }
  for (const t of input.tasks) { const b = t.status === "done" ? bucket(t.done_at) : -1; if (b >= 0) counts[b]++; }
  for (const n of input.notes) { const b = bucket(n.created_at); if (b >= 0) counts[b]++; }
  return counts.map((count, i) => ({ start: starts[i], count }));
}

/**
 * The week report: for each active person, what they put into the Brain in the last 7 days
 * (notes saved, opportunities opened, tasks finished), newest first. People with nothing still appear.
 */
export type ReportLine = { kind: "note" | "opp" | "done"; id: string; text: string; at: string };
export function weekReport(input: { today: string; people: DPerson[]; tasks: DTask[]; opps: DOpp[]; notes: DNote[] }) {
  const since = addDays(input.today, -6);
  const inWeek = (at: string | null) => !!at && at.slice(0, 10) >= since && at.slice(0, 10) <= input.today;
  return input.people.filter((p) => p.active).map((p) => {
    const lines: ReportLine[] = [
      ...input.notes.filter((n) => n.author_id === p.user_id && inWeek(n.created_at))
        .map((n) => ({ kind: "note" as const, id: n.id, text: n.title, at: n.created_at })),
      ...input.opps.filter((o) => o.owner_id === p.user_id && inWeek(o.created_at))
        .map((o) => ({ kind: "opp" as const, id: o.id, text: o.description, at: o.created_at })),
      ...input.tasks.filter((t) => t.assignee_id === p.user_id && t.status === "done" && inWeek(t.done_at))
        .map((t) => ({ kind: "done" as const, id: t.id, text: t.title, at: t.done_at as string })),
    ].sort((a, b) => b.at.localeCompare(a.at));
    const count = (k: ReportLine["kind"]) => lines.filter((l) => l.kind === k).length;
    return { id: p.user_id, name: p.display_name, notes: count("note"), opps: count("opp"), done: count("done"), lines };
  }).sort((a, b) => b.lines.length - a.lines.length || a.name.localeCompare(b.name));
}

/** The opening paragraph: plain-language state of the company, each number linking to its section. */
export type Segment = { text: string; href?: string; hot?: boolean };
export function briefing(lang: "ar" | "en", f: ReturnType<typeof facts>, money: string[], who: string[], isAdmin: boolean): Segment[] {
  const ar = lang === "ar";
  const out: Segment[] = [];
  const say = (text: string) => out.push({ text });
  const num = (n: number, word: string, href: string, hot = false) => out.push({ text: `${fmtNumber(n, lang)} ${word}`, href, hot });
  if (!f.overdue.length && !f.dueToday.length && !f.stale.length && !f.openOpps.length && !f.drafts.length) {
    say(ar ? "كل حاجة هادية. مفيش شغل متأخر ولا فرص مفتوحة لسه." : "All quiet. Nothing is overdue and there are no open opportunities yet.");
    return out;
  }
  if (f.overdue.length) {
    say(ar ? "فيه " : "There ");
    num(f.overdue.length, ar ? "مهمة متأخرة" : (f.overdue.length === 1 ? "overdue task" : "overdue tasks"), "#decide", true);
    if (who.length) say(ar ? ` عند ${who.join(" و")}` : ` with ${who.join(" and ")}`);
    if (f.dueToday.length) {
      say(ar ? "، و" : ", and ");
      num(f.dueToday.length, ar ? "مطلوبة النهارده" : "due today", "#team");
    }
    say(". ");
  } else if (f.dueToday.length) {
    say(ar ? "مفيش حاجة متأخرة، و" : "Nothing is overdue, and ");
    num(f.dueToday.length, ar ? "مهمة مطلوبة النهارده" : (f.dueToday.length === 1 ? "task is due today" : "tasks are due today"), "#team");
    say(". ");
  } else {
    say(ar ? "مفيش حاجة متأخرة ولا مطلوبة النهارده. " : "Nothing is overdue or due today. ");
  }
  if (f.openOpps.length) {
    say(ar ? "عندكم " : "You have ");
    num(f.openOpps.length, ar ? "فرصة مفتوحة" : "open opportunities", "#pipeline");
    if (money.length) say(ar ? ` بقيمة ${money.join(" و")}` : ` worth ${money.join(" and ")}`);
    if (f.stale.length) {
      say(ar ? "، منهم " : ", of which ");
      num(f.stale.length, ar ? "واقفة محتاجة متابعة" : (f.stale.length === 1 ? "has stalled" : "have stalled"), "#decide", true);
    }
    say(". ");
  }
  if (isAdmin && f.drafts.length) {
    num(f.drafts.length, ar ? "معلومة" : (f.drafts.length === 1 ? "note" : "notes"), "#decide");
    say(ar ? " مستنية مراجعتك." : " waiting for your review.");
  }
  return out;
}
