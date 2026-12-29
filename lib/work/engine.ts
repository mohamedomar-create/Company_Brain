import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cairoToday, findDate, formatDay, withoutPhrase } from "@/lib/domain/dates";
import {
  matchPeople, normalNumber, parseMoney, parseQuantity, promisedAmount, serialIn, splitFollowUp,
  type Money, type RequestKind, type WorkList,
} from "@/lib/domain/work";
import { numbersIn } from "@/lib/knowledge/consistency";
import type { Lang } from "@/lib/i18n";
import { W, money } from "./text";

export type Ctx = { workspaceId: string; userId: string; uiLang: Lang };

export type OpportunityCard = {
  type: "opportunity"; id: string; title: string; description: string;
  quantity: number | null; value: number | null; currency: string | null; stage: string;
  /** Set only on the card of something this message just created: the chat offers «تراجع» for it. */
  created?: true;
};
export type TaskCard = { type: "task"; id: string; title: string; due_on: string | null; status: string; created?: true };
export type ChoiceCard = { type: "choice"; pending_id: string; options: { value: string; label: string }[] };
export type NoteCard = { type: "knowledge_draft"; id: string; title: string; status?: "draft" | "published"; kind?: string; created?: true };
export type RequestCard = {
  type: "request"; id: string; kind: RequestKind; title: string; status: string;
  amount: number | null; currency: string | null; promised_on: string | null; account: string | null; created?: true;
};
export type WorkCard = OpportunityCard | TaskCard | ChoiceCard | NoteCard | RequestCard;
export type WorkOutput = { status: "done" | "failed"; content: string; meta: { cards?: WorkCard[]; retry?: boolean; ai?: boolean } };

/** Everything needed to create an opportunity; filled step by step through clarifications. */
export type OppDraft = {
  messageId: string;
  key: string;
  main: string;
  accountId: string | null;
  accountName: string | null;
  accountHint: string | null;   // name to create when the user picks "new customer"
  productId: string | null;
  quantity: number | null;
  money: Money | null;
  followUp: string | null;
  due: string | null;           // resolved Cairo date
  dueOptions: string[] | null;  // ambiguous date choices
};
/** pastOk: the member already chose to keep a date that has passed (item 14). */
export type TaskDraft = {
  messageId: string; key: string; title: string; due: string | null; dueOptions: string[] | null; pastOk?: boolean;
  /** Phase 5: a task given to someone else (managers and admins). */
  assigneeId?: string | null; assigneeName?: string | null;
};
/** Phase 5: an order, service request, collection promise or idea, filled step by step. */
export type RequestDraft = {
  messageId: string; key: string; kind: RequestKind; title: string;
  accountId: string | null; accountName: string | null;
  money: Money | null; due: string | null; dueOptions: string[] | null;
  details: Record<string, string | number>;
};
type Option = { value: string; label: string };

export type Pending =
  | { op: "opportunity"; need: "account" | "account_name" | "date"; draft: OppDraft; options?: { value: string; label: string }[]; lang: Lang }
  | { op: "task"; need: "date" | "assignee"; draft: TaskDraft; options?: { value: string; label: string }[]; lang: Lang }
  | { op: "request"; need: "account" | "account_name" | "date" | "amount"; draft: RequestDraft; options?: Option[]; lang: Lang }
  | { op: "accept"; need: "task"; options: Option[]; lang: Lang }
  | { op: "correct_number"; need: "target"; from: string; to: string; messageId: string; options: { value: string; label: string }[]; lang: Lang }
  | { op: "offer"; need: "record"; text: string; messageId: string; options: { value: string; label: string }[]; lang: Lang };

export type Hooks<T> = { note: (messageId: string, text: string, lang: Lang) => Promise<T> };

const failed = (lang: Lang): WorkOutput => ({ status: "failed", content: W[lang].failed, meta: { retry: true } });
const errCode = (e: { message?: string } | null) =>
  ["stale_version", "forbidden", "not_found", "invalid", "not_editable", "expired"].find((c) => e?.message?.includes(c)) ?? "failed";

// ───────────────────────── directory ─────────────────────────

type DirHit = { kind: "account" | "product"; id: string; name: string; match_length: number };

async function matchDirectory(sb: SupabaseClient, text: string): Promise<DirHit[] | null> {
  const { data, error } = await sb.rpc("match_directory", { p_text: text });
  return error ? null : (data as DirHit[]);
}

async function findAccounts(sb: SupabaseClient, hint: string) {
  const { data } = await sb.rpc("find_accounts", { p_hint: hint });
  return (data ?? []) as { id: string; name: string; exact: boolean }[];
}

// ───────────────────────── opportunities ─────────────────────────

/** Build a draft from free text (deterministic: directory, quantity, money, date, follow-up clause). */
export async function draftOpportunity(
  sb: SupabaseClient, messageId: string, key: string, body: string,
  hints: { accountHint?: string | null; productHint?: string | null; quantity?: number | null; money?: Money | null;
           followUp?: string | null; dateText?: string | null; context?: string } = {},
): Promise<OppDraft | null> {
  const today = cairoToday();
  const date = findDate(hints.dateText ?? body, today);
  const phrase = date?.phrase ?? null;
  const split = hints.followUp !== undefined
    ? { main: body, followUp: hints.followUp }
    : splitFollowUp(body, phrase);

  // Names found in the user's own words win; an AI hint only counts when it names exactly one account.
  const hits = await matchDirectory(sb, [split.main, hints.context, hints.productHint].filter(Boolean).join(" \n "));
  if (!hits) return null;
  const accounts = hits.filter((h) => h.kind === "account");
  const top = accounts.filter((a) => a.match_length === accounts[0]?.match_length);
  const product = hits.find((h) => h.kind === "product") ?? null;

  let accountId: string | null = null;
  let accountName: string | null = null;
  if (top.length === 1) {
    accountId = top[0].id; accountName = top[0].name;
  } else if (!top.length && hints.accountHint) {
    const exact = (await findAccounts(sb, hints.accountHint)).filter((f) => f.exact);
    if (exact.length === 1) { accountId = exact[0].id; accountName = exact[0].name; }
  }

  const main = (phrase && !split.followUp ? withoutPhrase(split.main, phrase) : split.main) || body;
  return {
    messageId, key, main,
    accountId, accountName, accountHint: hints.accountHint ?? null,
    productId: product?.id ?? null,
    quantity: hints.quantity !== undefined ? hints.quantity : parseQuantity(split.main),
    money: hints.money !== undefined ? hints.money : parseMoney(split.main),
    followUp: split.followUp ?? null,
    due: date?.kind === "date" ? date.date : null,
    dueOptions: date?.kind === "ambiguous" ? date.options : null,
  };
}

/** Ask for what is missing, or create the opportunity (+ follow-up task) exactly once. */
export async function finishOpportunity(sb: SupabaseClient, ctx: Ctx, d: OppDraft, lang: Lang): Promise<WorkOutput> {
  const w = W[lang];
  if (!d.accountId) {
    const candidates = d.accountHint ? await findAccounts(sb, d.accountHint)
      : ((await matchDirectory(sb, d.main)) ?? []).filter((h) => h.kind === "account").map((h) => ({ id: h.id, name: h.name }));
    const options = candidates.slice(0, 4).map((c) => ({ value: `account:${c.id}`, label: c.name }));
    if (d.accountHint) options.push({ value: "new", label: w.newAccount(d.accountHint) });
    if (options.length === 0) return ask(sb, d.messageId, { op: "opportunity", need: "account_name", draft: d, lang }, w.whichAccountName);
    return ask(sb, d.messageId, { op: "opportunity", need: "account", draft: d, options, lang },
      d.accountHint ? w.whichAccount : w.whichAccountOrType);
  }
  if (d.dueOptions) {
    const options = d.dueOptions.map((iso) => ({ value: `date:${iso}`, label: formatDay(iso, lang) }));
    return ask(sb, d.messageId, { op: "opportunity", need: "date", draft: d, options, lang }, w.whichDate);
  }

  const followUp = d.due ? (d.followUp || w.followUpDefault(d.accountName ?? "")) : d.followUp;
  const { data, error } = await sb.rpc("create_opportunity", {
    p_source_message_id: d.messageId, p_key: d.key, p_account_id: d.accountId, p_product_id: d.productId,
    p_description: d.main, p_quantity: d.quantity, p_value: d.money?.value ?? null, p_currency: d.money?.currency ?? null,
    p_followup_title: followUp, p_followup_due: followUp ? d.due : null,
  });
  if (error || !data) return failed(lang);

  const cards: WorkCard[] = [{
    type: "opportunity", id: data.id, title: d.accountName ?? "", description: d.main,
    quantity: d.quantity, value: d.money?.value ?? null, currency: d.money?.currency ?? null, stage: "identified",
    created: true,
  }];
  const lines = [w.oppSaved(d.accountName ?? "", d.main, d.quantity, d.money, data.duplicate)];
  if (data.task_id && followUp) {
    cards.push({ type: "task", id: data.task_id, title: followUp, due_on: d.due, status: "open", created: true });
    lines.push(w.followUpSaved(followUp, d.due ? formatDay(d.due, lang) : null));
  }
  return { status: "done", content: lines.join("\n"), meta: { cards } };
}

// ───────────────────────── tasks ─────────────────────────

export function draftTask(messageId: string, key: string, body: string, dateText?: string | null): TaskDraft {
  const date = findDate(dateText ?? body, cairoToday());
  const title = date && !dateText ? withoutPhrase(body, date.phrase) : body;
  return {
    messageId, key, title: title || body,
    due: date?.kind === "date" ? date.date : null,
    dueOptions: date?.kind === "ambiguous" ? date.options : null,
  };
}

export async function finishTask(sb: SupabaseClient, d: TaskDraft, lang: Lang): Promise<WorkOutput> {
  const w = W[lang];
  if (d.dueOptions) {
    const options = d.dueOptions.map((iso) => ({ value: `date:${iso}`, label: formatDay(iso, lang) }));
    return ask(sb, d.messageId, { op: "task", need: "date", draft: d, options, lang }, w.whichDate);
  }
  // A date that has already passed is never saved silently (item 14): today, or keep it?
  const today = cairoToday();
  if (d.due && d.due < today && !d.pastOk) {
    const options = [
      { value: `date:${today}`, label: w.useToday },
      { value: `date:${d.due}`, label: w.keepDate(formatDay(d.due, lang)) },
    ];
    return ask(sb, d.messageId, { op: "task", need: "date", draft: { ...d, pastOk: true }, options, lang }, w.pastDate);
  }
  const { data, error } = await sb.rpc("create_task", {
    p_source_message_id: d.messageId, p_key: d.key, p_title: d.title, p_assignee_id: d.assigneeId ?? null, p_due_on: d.due,
    p_opportunity_id: null,
  });
  if (error?.message.includes("forbidden") && d.assigneeName) return { status: "done", content: w.cannotAssignTo(d.assigneeName), meta: {} };
  if (error || !data) return failed(lang);
  const day = d.due ? formatDay(d.due, lang) : null;
  return {
    status: "done",
    content: d.assigneeId && d.assigneeName ? w.taskAssigned(d.assigneeName, d.title, day, data.duplicate) : w.taskSaved(d.title, day, data.duplicate),
    meta: { cards: [{ type: "task", id: data.id, title: d.title, due_on: d.due, status: data.status, created: true }] },
  };
}

// ───────────────────────── Phase 5: tasks for someone else ─────────────────────────

type Member = { user_id: string; display_name: string; role: string };

async function activeMembers(sb: SupabaseClient): Promise<Member[] | null> {
  const { data, error } = await sb.from("memberships").select("user_id, display_name, role").eq("active", true);
  return error ? null : (data as Member[]);
}

/** «مهمة لأحمد: …»: a manager or admin gives a task to someone; an employee is told how it works. */
export async function assignTask(
  sb: SupabaseClient, ctx: Ctx, messageId: string, body: string, who: string, lang: Lang,
): Promise<WorkOutput> {
  const w = W[lang];
  const people = await activeMembers(sb);
  if (!people) return failed(lang);
  const me = people.find((p) => p.user_id === ctx.userId);
  const found = matchPeople(people, who);
  // «task for tomorrow: …» is not a person: a task for the sender, with that date.
  if (!found.length && findDate(who, cairoToday())) return finishTask(sb, draftTask(messageId, "task", body, `${who} ${body}`), lang);
  if (found.length === 1 && found[0].user_id === ctx.userId) return finishTask(sb, draftTask(messageId, "task", body), lang);
  if (me?.role === "employee") return { status: "done", content: w.cannotAssign, meta: {} };
  if (!found.length) return { status: "done", content: w.noPerson(who), meta: {} };
  const d = draftTask(messageId, "task", body);
  if (found.length > 1) {
    const options = found.slice(0, 5).map((p) => ({ value: `member:${p.user_id}`, label: p.display_name }));
    return ask(sb, messageId, { op: "task", need: "assignee", draft: d, options, lang }, w.whichPerson);
  }
  return finishTask(sb, { ...d, assigneeId: found[0].user_id, assigneeName: found[0].display_name }, lang);
}

/** «قبلت المهمة»: accept the one task waiting for the sender, or ask which. */
export async function acceptTask(sb: SupabaseClient, ctx: Ctx, messageId: string, lang: Lang): Promise<WorkOutput> {
  const w = W[lang];
  const { data, error } = await sb.from("tasks").select("id, title, version").eq("assignee_id", ctx.userId)
    .eq("status", "pending_ack").order("created_at", { ascending: true }).limit(6);
  if (error) return failed(lang);
  const waiting = (data ?? []) as { id: string; title: string; version: number }[];
  if (!waiting.length) return { status: "done", content: w.nothingToAccept, meta: {} };
  if (waiting.length === 1) return acknowledge(sb, waiting, lang);
  const options = [
    ...waiting.slice(0, 5).map((t) => ({ value: `task:${t.id}:${t.version}`, label: t.title.slice(0, 80) })),
    { value: "all", label: w.acceptAll },
  ];
  return ask(sb, messageId, { op: "accept", need: "task", options, lang }, w.whichTask);
}

async function acknowledge(sb: SupabaseClient, tasks: { id: string; title: string; version: number }[], lang: Lang): Promise<WorkOutput> {
  const w = W[lang];
  const ok: string[] = [];
  for (const t of tasks) {
    const { error } = await sb.rpc("task_action", { p_id: t.id, p_version: t.version, p_action: "acknowledge", p_note: null, p_due_on: null });
    if (!error) ok.push(t.title);
  }
  if (!ok.length) return failed(lang);
  return { status: "done", content: w.accepted(ok), meta: {} };
}

// ───────────────────────── Phase 5: requests ─────────────────────────

/** Build a request from the user's words: customer from the directory, amount and date for a promise. */
export async function draftRequest(
  sb: SupabaseClient, messageId: string, key: string, kind: RequestKind, body: string,
): Promise<RequestDraft | null> {
  const hits = kind === "idea" ? [] : await matchDirectory(sb, body);
  if (!hits) return null;
  const accounts = hits.filter((h) => h.kind === "account");
  const top = accounts.filter((a) => a.match_length === accounts[0]?.match_length);
  const product = hits.find((h) => h.kind === "product");
  const date = kind === "collection" ? findDate(body, cairoToday()) : null;
  const details: Record<string, string | number> = {};
  if (kind === "order") {
    const qty = parseQuantity(body);
    if (qty) details.quantity = qty;
    if (product) details.product = product.name;
  }
  if (kind === "service") {
    const serial = serialIn(body);
    if (serial) details.serial = serial;
    if (product) details.device = product.name;
  }
  return {
    messageId, key, kind, title: body,
    accountId: top.length === 1 ? top[0].id : null, accountName: top.length === 1 ? top[0].name : null,
    money: kind === "collection" ? promisedAmount(body) : null,
    due: date?.kind === "date" ? date.date : null,
    dueOptions: date?.kind === "ambiguous" ? date.options : null,
    details,
  };
}

/** Ask for what is missing, or record the request exactly once. */
export async function finishRequest(sb: SupabaseClient, d: RequestDraft, lang: Lang): Promise<WorkOutput> {
  const w = W[lang];
  if (d.kind !== "idea" && !d.accountId) {
    const hits = ((await matchDirectory(sb, d.title)) ?? []).filter((h) => h.kind === "account");
    const options = hits.slice(0, 4).map((h) => ({ value: `account:${h.id}`, label: h.name }));
    if (!options.length) return ask(sb, d.messageId, { op: "request", need: "account_name", draft: d, lang }, w.whichCustomer(d.kind));
    return ask(sb, d.messageId, { op: "request", need: "account", draft: d, options, lang }, w.whichAccountOrType);
  }
  if (d.kind === "collection") {
    if (!d.money) return ask(sb, d.messageId, { op: "request", need: "amount", draft: d, lang }, w.howMuch);
    if (d.dueOptions) {
      const options = d.dueOptions.map((iso) => ({ value: `date:${iso}`, label: formatDay(iso, lang) }));
      return ask(sb, d.messageId, { op: "request", need: "date", draft: d, options, lang }, w.whichDate);
    }
    if (!d.due) return ask(sb, d.messageId, { op: "request", need: "date", draft: d, lang }, w.whenPromised);
  }
  const { data, error } = await sb.rpc("create_request", {
    p_source_message_id: d.messageId, p_key: d.key, p_kind: d.kind, p_title: d.title, p_account_id: d.accountId,
    p_details: d.details, p_amount: d.money?.value ?? null, p_currency: d.money?.currency ?? null, p_promised_on: d.due,
  });
  if (error || !data) return failed(lang);
  const day = d.due ? formatDay(d.due, lang) : null;
  const lines = d.kind === "collection"
    ? [w.promiseSaved(d.accountName ?? "", money(d.money, lang) ?? "", day ?? "", data.duplicate), w.promiseIsNotReceipt]
    : [w.requestSaved(d.kind, d.accountName, d.title, data.duplicate)];
  lines.push(data.owner_name ? w.routedTo(data.owner_name) : w.waitsForOwner);
  return {
    status: "done",
    content: lines.join("\n"),
    meta: { cards: [{
      type: "request", id: data.id, kind: d.kind, title: d.title, status: data.status, amount: d.money?.value ?? null,
      currency: d.money?.currency ?? null, promised_on: d.due, account: d.accountName, created: true,
    }] },
  };
}

// ───────────────────────── corrections ─────────────────────────

type OppRow = { id: string; version: number; quantity: number | null; description: string; stage?: string; account: { name: string } | null };
type NoteRow = { id: string; title: string; content: string; status: string; kind: string };
type Target = { value: string; label: string };

const CLOSED = ["won", "lost"];
const isInt = (n: string) => /^\d+$/.test(n);

/** Items among these ids that contain the wrong number, in the order given (newest card first). */
async function targetsAmong(
  sb: SupabaseClient, from: string, to: string, oppIds: string[], noteIds: string[], lang: Lang,
): Promise<Target[]> {
  const w = W[lang];
  const out: Target[] = [];
  if (noteIds.length) {
    const { data } = await sb.from("knowledge_items").select("id, title, content, status, kind").in("id", noteIds);
    for (const n of ((data ?? []) as NoteRow[]).sort((a, b) => noteIds.indexOf(a.id) - noteIds.indexOf(b.id))) {
      if ((n.status === "draft" || n.status === "published") && numbersIn(n.content).includes(from))
        out.push({ value: `note:${n.id}`, label: w.noteLabel(n.title) });
    }
  }
  if (oppIds.length && isInt(from) && isInt(to)) {
    const { data } = await sb.from("opportunities").select("id, version, quantity, description, stage, account:accounts(name)")
      .in("id", oppIds).eq("quantity", Number(from)).not("stage", "in", "(won,lost)");
    for (const o of ((data ?? []) as unknown as OppRow[]).sort((a, b) => oppIds.indexOf(a.id) - oppIds.indexOf(b.id))) {
      if (o.quantity === Number(from) && !CLOSED.includes(o.stage ?? ""))
        out.push({ value: `opp:${o.id}`, label: w.oppLabel(o.account?.name ?? "", o.description) });
    }
  }
  return out;
}

/**
 * «مش ٤٥ يوم، هي ٣٠»: fix the number in what the user touched last — the newest reply that showed a note or a deal
 * containing it. If that reply showed more than one, or nothing recent matches and several older items do, ask.
 */
export async function correctNumber(
  sb: SupabaseClient, ctx: Ctx, messageId: string, from: string, to: string, lang: Lang,
): Promise<WorkOutput> {
  const w = W[lang];
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { data: recent } = await sb.from("messages").select("meta").eq("author", "brain")
    .gte("created_at", since).order("created_at", { ascending: false }).limit(10);

  let found: Target[] = [];
  for (const m of recent ?? []) {
    const cards = ((m.meta as { cards?: { type: string; id?: string }[] })?.cards ?? []);
    const oppIds = cards.filter((c) => c.type === "opportunity" && c.id).map((c) => c.id!);
    const noteIds = cards.filter((c) => (c.type === "knowledge_draft" || c.type === "knowledge_source") && c.id).map((c) => c.id!);
    if (!oppIds.length && !noteIds.length) continue;
    found = await targetsAmong(sb, from, to, oppIds, noteIds, lang);
    if (found.length) break;
  }

  if (!found.length) {
    // Nothing recent: the user's own open deals and recent notes with that number.
    const [{ data: opps }, { data: notes }] = await Promise.all([
      isInt(from) && isInt(to)
        ? sb.from("opportunities").select("id").eq("owner_id", ctx.userId).eq("quantity", Number(from))
          .not("stage", "in", "(won,lost)").order("updated_at", { ascending: false }).limit(5)
        : Promise.resolve({ data: [] }),
      sb.from("knowledge_items").select("id").eq("author_id", ctx.userId).in("status", ["draft", "published"])
        .order("updated_at", { ascending: false }).limit(20),
    ]);
    found = await targetsAmong(sb, from, to, ((opps ?? []) as { id: string }[]).map((o) => o.id),
      ((notes ?? []) as { id: string }[]).map((n) => n.id), lang);
    found = found.slice(0, 4);
  }

  if (found.length === 0) return { status: "done", content: w.noNumberFound(from), meta: {} };
  if (found.length > 1) {
    return ask(sb, messageId, { op: "correct_number", need: "target", from, to, messageId, options: found, lang }, w.whichItem(from));
  }
  return (await applyCorrection(sb, found[0].value, from, to, messageId, lang)) ?? failed(lang);
}

function applyCorrection(sb: SupabaseClient, target: string, from: string, to: string, messageId: string, lang: Lang) {
  if (target.startsWith("opp:")) return applyQuantity(sb, target.slice(4), Number(to), messageId, lang);
  if (target.startsWith("note:")) return applyNoteNumber(sb, target.slice(5), from, to, lang);
  return Promise.resolve(null);
}

/** Replace a whole number in text, keeping the digit style it was written in (٤٥ → ٣٠, 45 → 30). */
export function replaceNumber(text: string, from: string, to: string): string {
  const arabic = (n: string) => n.replace(/\d/g, (d) => String.fromCharCode(0x0660 + Number(d))).replace(".", "٫");
  return text.replace(/(?<![\d٠-٩.٫])[\d٠-٩]+(?:[.٫][\d٠-٩]+)?(?![\d٠-٩])/gu, (tok) =>
    normalNumber(tok) === from ? (/[٠-٩]/.test(tok) ? arabic(to) : to) : tok);
}

async function applyNoteNumber(sb: SupabaseClient, id: string, from: string, to: string, lang: Lang): Promise<WorkOutput> {
  const w = W[lang];
  const { data: n } = await sb.from("knowledge_items").select("id, title, content, status, kind").eq("id", id).maybeSingle();
  if (!n) return { status: "done", content: w.errors.not_found, meta: {} };
  const note = n as NoteRow;
  const content = replaceNumber(note.content, from, to);
  const { data, error } = await sb.rpc("correct_knowledge", { p_id: note.id, p_title: "", p_content: content });
  if (error || !data) {
    const code = errCode(error);
    return { status: "done", content: code === "forbidden" ? w.noteNeedsAdmin : w.errors[code as keyof typeof w.errors] ?? w.failed, meta: {} };
  }
  const policyPending = note.kind === "policy" && data.status === "draft";
  return {
    status: "done",
    content: [w.noteCorrected, `${w.before}: ${note.content}`, `${w.after}: ${content}`, ...(policyPending ? [w.policyPending] : [])].join("\n"),
    meta: { cards: [{ type: "knowledge_draft", id: data.id, title: data.title, status: data.status, kind: policyPending ? "policy_draft" : note.kind }] },
  };
}

async function applyQuantity(sb: SupabaseClient, oppId: string, to: number, messageId: string, lang: Lang): Promise<WorkOutput> {
  const w = W[lang];
  const { data: o } = await sb.from("opportunities").select("id, version, quantity, description, value, currency, stage, account:accounts(name)")
    .eq("id", oppId).maybeSingle();
  if (!o) return { status: "done", content: w.errors.not_found, meta: {} };
  const { error } = await sb.rpc("update_opportunity", {
    p_id: o.id, p_version: o.version, p_patch: { quantity: to }, p_source_message_id: messageId,
  });
  if (error) return { status: "done", content: w.errors[errCode(error) as keyof typeof w.errors] ?? w.failed, meta: {} };
  const name = (o.account as unknown as { name: string } | null)?.name ?? "";
  return {
    status: "done",
    content: w.qtyCorrected(name, o.quantity, to),
    meta: { cards: [{ type: "opportunity", id: o.id, title: name, description: o.description, quantity: to,
      value: o.value, currency: o.currency, stage: o.stage }] },
  };
}

// ───────────────────────── lists (SQL + RLS, never the model) ─────────────────────────

export async function listWork(sb: SupabaseClient, ctx: Ctx, list: WorkList, lang: Lang): Promise<WorkOutput> {
  const w = W[lang];
  const today = cairoToday();
  if (list === "my_opportunities") {
    const { data, error } = await sb.from("opportunities")
      .select("id, description, quantity, value, currency, stage, next_action_date, account:accounts(name)")
      .eq("owner_id", ctx.userId).not("stage", "in", "(won,lost)").order("updated_at", { ascending: false }).limit(10);
    if (error) return failed(lang);
    if (!data?.length) return { status: "done", content: w.noOpps, meta: {} };
    const cards: WorkCard[] = data.map((o) => ({
      type: "opportunity", id: o.id, title: (o.account as unknown as { name: string } | null)?.name ?? "",
      description: o.description, quantity: o.quantity, value: o.value, currency: o.currency, stage: o.stage,
    }));
    return { status: "done", content: w.oppsHeader(data.length), meta: { cards } };
  }

  let q = sb.from("tasks").select("id, title, due_on, status, assignee_id")
    .in("status", ["pending_ack", "open", "in_progress"]).order("due_on", { ascending: true, nullsFirst: false }).limit(50);
  if (list === "my_tasks" || list === "today") q = q.eq("assignee_id", ctx.userId);
  else q = q.lt("due_on", today);
  const { data, error } = await q;
  if (error) return failed(lang);
  const tasks = data ?? [];
  if (list === "overdue") {
    if (!tasks.length) return { status: "done", content: w.noOverdue, meta: {} };
    const ids = [...new Set(tasks.map((t) => t.assignee_id))];
    const { data: people } = await sb.from("memberships").select("user_id, display_name").in("user_id", ids);
    const name = new Map((people ?? []).map((p) => [p.user_id, p.display_name]));
    const byPerson = ids.map((id) => `• ${name.get(id) ?? "—"}: ${tasks.filter((t) => t.assignee_id === id).length}`);
    return {
      status: "done", content: [w.overdueHeader(tasks.length), ...byPerson].join("\n"),
      meta: { cards: tasks.slice(0, 10).map((t) => ({ type: "task", id: t.id, title: t.title, due_on: t.due_on, status: t.status })) },
    };
  }
  const card = (t: (typeof tasks)[number]): WorkCard => ({ type: "task", id: t.id, title: t.title, due_on: t.due_on, status: t.status });
  if (list === "today") {
    const due = tasks.filter((t) => t.due_on === today);
    const late = tasks.filter((t) => t.due_on && t.due_on < today);
    return {
      status: "done", content: w.todaySummary(due.length, late.length),
      meta: { cards: [...due, ...late].slice(0, 10).map(card) },
    };
  }
  if (!tasks.length) return { status: "done", content: w.noTasks, meta: {} };
  const overdue = tasks.filter((t) => t.due_on && t.due_on < today).length;
  const dueToday = tasks.filter((t) => t.due_on === today).length;
  const upcoming = tasks.filter((t) => t.due_on && t.due_on > today).length;
  const unscheduled = tasks.filter((t) => !t.due_on).length;
  const pending = tasks.filter((t) => t.status === "pending_ack").length;
  return {
    status: "done",
    content: w.tasksSummary({ total: tasks.length, overdue, dueToday, upcoming, unscheduled, pending }),
    meta: { cards: tasks.slice(0, 10).map((t) => ({ type: "task", id: t.id, title: t.title, due_on: t.due_on, status: t.status })) },
  };
}

// ───────────────────────── without the AI: offer, never guess ─────────────────────────

/**
 * No model available and the message looks like work (a known customer, a quantity, a price or a date):
 * ask what to record, with buttons. Returns null when nothing in the message suggests a record.
 */
export async function offerRecord(sb: SupabaseClient, messageId: string, text: string, lang: Lang): Promise<WorkOutput | null> {
  if (text.length > 1000) return null;
  const hits = (await matchDirectory(sb, text)) ?? [];
  const account = hits.some((h) => h.kind === "account");
  const amount = parseQuantity(text) != null || parseMoney(text) != null;
  const date = findDate(text, cairoToday()) != null;
  if (!account && !amount && !date) return null;
  const w = W[lang];
  const options = [
    ...(account || amount ? [{ value: "rec:opp", label: w.recordOpp }] : []),
    ...(date ? [{ value: "rec:task", label: w.recordTask }] : []),
    { value: "rec:note", label: w.recordNote },
    { value: "rec:no", label: w.recordNo },
  ];
  return ask(sb, messageId, { op: "offer", need: "record", text, messageId, options, lang }, w.offer);
}

// ───────────────────────── clarifications ─────────────────────────

async function ask(sb: SupabaseClient, messageId: string, pending: Pending, question: string): Promise<WorkOutput> {
  const { data, error } = await sb.rpc("create_pending", {
    p_kind: "clarification", p_payload: pending, p_source_message_id: messageId, p_ttl_minutes: 15,
  });
  if (error || !data) return failed(pending.lang);
  const options = "options" in pending && pending.options ? pending.options : [];
  return {
    status: "done",
    content: [question, ...options.map((o, i) => `${i + 1}. ${o.label}`)].join("\n"),
    meta: { cards: options.length ? [{ type: "choice", pending_id: data.id, options }] : [] },
  };
}

/** The user's open clarification, if any (RLS: own rows only). */
export async function openPending(sb: SupabaseClient): Promise<{ id: string; payload: Pending } | null> {
  const { data } = await sb.from("pending_actions").select("id, payload").eq("status", "open")
    .gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }).limit(1).maybeSingle();
  return data ? { id: data.id, payload: data.payload as Pending } : null;
}

/**
 * Try to read the message as the answer to the open clarification: a choice value from a button,
 * an option number, a date, or (when a customer name was asked for) a short name.
 * Returns null when the message is not an answer (it is then handled normally).
 */
export function answerFor(p: Pending, text: string, choice?: string): string | null {
  const options = "options" in p && p.options ? p.options : [];
  if (choice) return options.some((o) => o.value === choice) || choice === "new" ? choice : null;
  const t = text.trim();
  const n = Number(t.replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)));
  if (Number.isInteger(n) && n >= 1 && n <= options.length) return options[n - 1].value;
  const byLabel = options.find((o) => o.label.trim() === t);
  if (byLabel) return byLabel.value;
  if (p.need === "date") {
    const d = findDate(t, cairoToday());
    return d?.kind === "date" ? `date:${d.date}` : null;
  }
  if (p.need === "amount") {
    const m = promisedAmount(t) ?? (/^[\d٠-٩][\d٠-٩,٬.]*$/u.test(t) ? promisedAmount(`يحول ${t}`) : null);
    return m ? `amount:${m.value}:${m.currency}` : null;
  }
  if ((p.need === "account_name" || p.need === "account") && t.length <= 80 && t.split(/\s+/).length <= 6 && !/[؟?]/.test(t))
    return `name:${t}`;
  return null;
}

/** Apply an answer to a claimed clarification and continue. */
export async function resume<T = WorkOutput>(
  sb: SupabaseClient, ctx: Ctx, pendingId: string, answer: string, hooks?: Hooks<T>,
): Promise<WorkOutput | T | null> {
  const { data, error } = await sb.rpc("claim_pending", { p_id: pendingId });
  if (error || !data) return null; // expired or already answered: handle the message normally
  const p = data.payload as Pending;
  const w = W[p.lang];

  if (p.op === "offer") {
    if (answer === "rec:no") return { status: "done", content: w.recordSkipped, meta: {} };
    if (answer === "rec:note") return hooks ? hooks.note(p.messageId, p.text, p.lang) : null;
    if (answer === "rec:task") return finishTask(sb, draftTask(p.messageId, "task", p.text), p.lang);
    if (answer === "rec:opp") {
      const d = await draftOpportunity(sb, p.messageId, "opp", p.text);
      return d ? finishOpportunity(sb, ctx, d, p.lang) : failed(p.lang);
    }
    return null;
  }
  if (p.op === "correct_number") return applyCorrection(sb, answer, p.from, p.to, p.messageId, p.lang);
  if (p.op === "task") {
    if (answer.startsWith("member:")) {
      const label = p.options?.find((o) => o.value === answer)?.label ?? null;
      return finishTask(sb, { ...p.draft, assigneeId: answer.slice(7), assigneeName: label }, p.lang);
    }
    return answer.startsWith("date:") ? finishTask(sb, { ...p.draft, due: answer.slice(5), dueOptions: null }, p.lang) : null;
  }
  if (p.op === "accept") {
    const all = p.options.filter((o) => o.value.startsWith("task:"));
    const picked = answer === "all" ? all : all.filter((o) => o.value === answer);
    if (!picked.length) return null;
    return acknowledge(sb, picked.map((o) => {
      const [, id, version] = o.value.split(":");
      return { id, version: Number(version), title: o.label };
    }), p.lang);
  }
  if (p.op === "request") {
    const r = { ...p.draft };
    if (answer.startsWith("date:")) { r.due = answer.slice(5); r.dueOptions = null; }
    else if (answer.startsWith("amount:")) {
      const [, value, currency] = answer.split(":");
      r.money = { value: Number(value), currency: currency as Money["currency"] };
    } else if (answer.startsWith("account:")) {
      const { data: a } = await sb.from("accounts").select("id, name").eq("id", answer.slice(8)).maybeSingle();
      if (!a) return { status: "done", content: w.errors.not_found, meta: {} };
      r.accountId = a.id; r.accountName = a.name;
    } else if (answer.startsWith("name:")) {
      const { data: a, error: aErr } = await sb.rpc("create_account", { p_name: answer.slice(5), p_aliases: [], p_location: null });
      if (aErr || !a) return failed(p.lang);
      r.accountId = a.id; r.accountName = a.name;
      const out = await finishRequest(sb, r, p.lang);
      if (!a.duplicate) out.content = `${w.accountCreated(a.name)}\n${out.content}`;
      return out;
    } else return null;
    return finishRequest(sb, r, p.lang);
  }
  const d = { ...p.draft };
  if (answer.startsWith("date:")) { d.due = answer.slice(5); d.dueOptions = null; }
  else if (answer.startsWith("account:")) {
    const { data: a } = await sb.from("accounts").select("id, name").eq("id", answer.slice(8)).maybeSingle();
    if (!a) return { status: "done", content: w.errors.not_found, meta: {} };
    d.accountId = a.id; d.accountName = a.name;
  } else if (answer === "new" || answer.startsWith("name:")) {
    const name = answer === "new" ? d.accountHint : answer.slice(5);
    if (!name) return null;
    const { data: a, error: aErr } = await sb.rpc("create_account", { p_name: name, p_aliases: [], p_location: null });
    if (aErr || !a) return failed(p.lang);
    d.accountId = a.id; d.accountName = a.name;
    const out = await finishOpportunity(sb, ctx, d, p.lang);
    if (!a.duplicate) out.content = `${w.accountCreated(a.name)}\n${out.content}`;
    return out;
  } else return null;
  return finishOpportunity(sb, ctx, d, p.lang);
}

