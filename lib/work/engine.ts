import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cairoToday, findDate, formatDay, withoutPhrase } from "@/lib/domain/dates";
import { parseMoney, parseQuantity, splitFollowUp, type Money } from "@/lib/domain/work";
import type { Lang } from "@/lib/i18n";
import { W } from "./text";

export type Ctx = { workspaceId: string; userId: string; uiLang: Lang };

export type OpportunityCard = {
  type: "opportunity"; id: string; title: string; description: string;
  quantity: number | null; value: number | null; currency: string | null; stage: string;
};
export type TaskCard = { type: "task"; id: string; title: string; due_on: string | null; status: string };
export type ChoiceCard = { type: "choice"; pending_id: string; options: { value: string; label: string }[] };
export type WorkCard = OpportunityCard | TaskCard | ChoiceCard;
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
export type TaskDraft = { messageId: string; key: string; title: string; due: string | null; dueOptions: string[] | null };

export type Pending =
  | { op: "opportunity"; need: "account" | "account_name" | "date"; draft: OppDraft; options?: { value: string; label: string }[]; lang: Lang }
  | { op: "task"; need: "date"; draft: TaskDraft; options?: { value: string; label: string }[]; lang: Lang }
  | { op: "correct_quantity"; need: "opportunity"; to: number; messageId: string; options: { value: string; label: string }[]; lang: Lang }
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
  }];
  const lines = [w.oppSaved(d.accountName ?? "", d.main, d.quantity, d.money, data.duplicate)];
  if (data.task_id && followUp) {
    cards.push({ type: "task", id: data.task_id, title: followUp, due_on: d.due, status: "open" });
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
  const { data, error } = await sb.rpc("create_task", {
    p_source_message_id: d.messageId, p_key: d.key, p_title: d.title, p_assignee_id: null, p_due_on: d.due, p_opportunity_id: null,
  });
  if (error || !data) return failed(lang);
  return {
    status: "done",
    content: w.taskSaved(d.title, d.due ? formatDay(d.due, lang) : null, data.duplicate),
    meta: { cards: [{ type: "task", id: data.id, title: d.title, due_on: d.due, status: data.status }] },
  };
}

// ───────────────────────── corrections ─────────────────────────

type OppRow = { id: string; version: number; quantity: number | null; description: string; account: { name: string } | null };

/** "مش ١٠ أجهزة، هما ٦": the opportunity shown in the latest reply, or the user's only open one with that quantity. */
export async function correctQuantity(sb: SupabaseClient, ctx: Ctx, messageId: string, from: number, to: number, lang: Lang): Promise<WorkOutput> {
  const w = W[lang];
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { data: recent } = await sb.from("messages").select("meta").eq("author", "brain")
    .gte("created_at", since).order("created_at", { ascending: false }).limit(5);
  const shown = (recent ?? []).flatMap((m) => ((m.meta as { cards?: WorkCard[] })?.cards ?? []))
    .filter((c): c is OpportunityCard => c.type === "opportunity").map((c) => c.id);

  const sel = "id, version, quantity, description, account:accounts(name)";
  let rows: OppRow[] = [];
  if (shown.length) {
    const { data } = await sb.from("opportunities").select(sel).in("id", shown).eq("quantity", from).not("stage", "in", "(won,lost)");
    rows = ((data ?? []) as unknown as OppRow[]).sort((a, b) => shown.indexOf(a.id) - shown.indexOf(b.id)).slice(0, 1);
  }
  if (!rows.length) {
    const { data } = await sb.from("opportunities").select(sel).eq("owner_id", ctx.userId).eq("quantity", from)
      .not("stage", "in", "(won,lost)").order("updated_at", { ascending: false }).limit(5);
    rows = (data ?? []) as unknown as OppRow[];
  }
  if (rows.length === 0) return { status: "done", content: w.noOppWithQty(from), meta: {} };
  if (rows.length > 1) {
    const options = rows.map((r) => ({ value: `opp:${r.id}`, label: `${r.account?.name ?? ""} — ${r.description}`.slice(0, 80) }));
    return ask(sb, messageId, { op: "correct_quantity", need: "opportunity", to, messageId, options, lang }, w.whichOpp);
  }
  return applyQuantity(sb, rows[0].id, to, messageId, lang);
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

export async function listWork(sb: SupabaseClient, ctx: Ctx, list: "my_tasks" | "my_opportunities" | "overdue", lang: Lang): Promise<WorkOutput> {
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
  if (list === "my_tasks") q = q.eq("assignee_id", ctx.userId);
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
  if (p.op === "correct_quantity") {
    return answer.startsWith("opp:") ? applyQuantity(sb, answer.slice(4), p.to, p.messageId, p.lang) : null;
  }
  if (p.op === "task") {
    return answer.startsWith("date:") ? finishTask(sb, { ...p.draft, due: answer.slice(5), dueOptions: null }, p.lang) : null;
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

