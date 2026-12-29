"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabase/server";
import { fieldError, fieldQuery, parseDayInput, type FieldError } from "@/lib/forms";

// Authorization and state rules are enforced in the database functions; these only validate input.
const KNOWN = [
  "forbidden", "stale_version", "invalid_transition", "invalid", "not_found", "not_editable",
  "reason_required", "outcome_required", "next_action_required", "account_required", "note_required",
] as const;
export type WorkError = (typeof KNOWN)[number] | "failed";
const errorCode = (message: string): WorkError => KNOWN.find((k) => message.includes(k)) ?? "failed";

const opt = (max: number) => z.string().trim().max(max).transform((v) => v || null);
// A date from the picker or typed by hand (١٧/١٢/٢٠٢٦, 17-12-2026, 2026-12-17).
const day = z.string().transform((v, ctx) => {
  const d = parseDayInput(v);
  if (d === "bad") { ctx.addIssue({ code: "custom", message: "date" }); return z.NEVER; }
  return d;
});
const DATE_FIELDS = ["due", "followDue", "nextDate"];
const back = (path: string, result: { ok?: string; error?: string; field?: FieldError; extra?: string }): never => {
  revalidatePath("/work");
  revalidatePath("/dashboard");
  const q = (result.field ? fieldQuery(result.field) : result.error ? `error=${result.error}` : `ok=${result.ok}`) + (result.extra ?? "");
  redirect(`${path}${path.includes("?") ? "&" : "?"}${q}`);
};
const field = (f: FormData, k: string) => (f.get(k) as string | null) ?? "";
const BACK = ["/work", "/work?tab=opps", "/work?tab=requests", "/dashboard"];
const backTo = (f: FormData) => (BACK.includes(field(f, "back")) ? field(f, "back") : "/work");

// ───────────── tasks ─────────────

const taskSchema = z.object({
  key: z.uuid(), title: z.string().trim().min(1).max(300), due: day, assignee: z.union([z.uuid(), z.literal("")]),
  opportunity: z.union([z.uuid(), z.literal("")]),
});

export async function createTask(f: FormData) {
  const p = taskSchema.safeParse({
    key: field(f, "key"), title: field(f, "title"), due: field(f, "due"), assignee: field(f, "assignee"),
    opportunity: field(f, "opportunity") ?? "",
  });
  if (!p.success) back(backTo(f), { field: fieldError(p.error.issues, DATE_FIELDS) });
  const { key, title, due, assignee, opportunity } = p.data!;
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("create_task", {
    p_source_message_id: null, p_key: key, p_title: title, p_assignee_id: assignee || null, p_due_on: due, p_opportunity_id: opportunity || null,
  });
  back(backTo(f), error ? { error: errorCode(error.message) } : { ok: data?.duplicate ? "duplicate" : "created" });
}

const actionSchema = z.object({
  id: z.uuid(), version: z.coerce.number().int().positive(),
  action: z.enum(["acknowledge", "start", "complete", "cancel", "reschedule", "reopen"]),
  note: opt(1000), due: day,
});

export async function taskAction(f: FormData) {
  const p = actionSchema.safeParse({
    id: field(f, "id"), version: field(f, "version"), action: field(f, "action"), note: field(f, "note"), due: field(f, "due"),
  });
  if (!p.success) back(backTo(f), { field: fieldError(p.error.issues, DATE_FIELDS) });
  const { id, version, action, note, due } = p.data!;
  if (action === "reschedule" && !due) back(backTo(f), { field: { field: "due", problem: "required" } });
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("task_action", { p_id: id, p_version: version, p_action: action, p_note: note, p_due_on: due });
  if (error) back(backTo(f), { error: errorCode(error.message) });
  // Completed: the page offers Undo for 5 seconds (item 13), with the version the undo must match.
  if (action === "complete") back(backTo(f), { ok: "done", extra: `&undo=${id}&uv=${Number(data?.version ?? version + 1)}` });
  back(backTo(f), { ok: action === "reopen" ? "reopened" : "updated" });
}

// ───────────── opportunities ─────────────

const money = {
  value: z.string().trim().transform((v) => v.replace(/,/g, "")).transform((v) => (v === "" ? null : Number(v)))
    .pipe(z.number().nonnegative().max(1e12).nullable()),
  currency: z.union([z.enum(["EGP", "USD", "EUR"]), z.literal("")]).transform((v) => v || null),
};
const qty = z.string().trim().transform((v) => (v === "" ? null : Number(v))).pipe(z.number().int().positive().max(1_000_000).nullable());

const oppSchema = z.object({
  key: z.uuid(), account: z.union([z.uuid(), z.literal("")]), newAccount: opt(200), product: z.union([z.uuid(), z.literal("")]),
  description: z.string().trim().min(1).max(1000), quantity: qty, ...money, followUp: opt(300), followDue: day,
});

export async function createOpportunity(f: FormData) {
  const p = oppSchema.safeParse(Object.fromEntries(
    ["key", "account", "newAccount", "product", "description", "quantity", "value", "currency", "followUp", "followDue"]
      .map((k) => [k, field(f, k)])));
  if (!p.success) back("/work?tab=opps", { field: fieldError(p.error.issues, DATE_FIELDS) });
  const v = p.data!;
  if (v.value != null && !v.currency) back("/work?tab=opps", { field: { field: "currency", problem: "required" } });
  const sb = await supabaseServer();
  let accountId = v.account || null;
  if (!accountId && v.newAccount) {
    const { data, error } = await sb.rpc("create_account", { p_name: v.newAccount, p_aliases: [], p_location: null });
    if (error || !data) back("/work?tab=opps", { error: errorCode(error?.message ?? "") });
    accountId = data.id;
  }
  if (!accountId) back("/work?tab=opps", { field: { field: "account", problem: "required" } });
  const { data, error } = await sb.rpc("create_opportunity", {
    p_source_message_id: null, p_key: v.key, p_account_id: accountId, p_product_id: v.product || null,
    p_description: v.description, p_quantity: v.quantity, p_value: v.value, p_currency: v.value == null ? null : v.currency,
    p_followup_title: v.followUp ?? (v.followDue ? v.description.slice(0, 300) : null), p_followup_due: v.followDue,
  });
  back("/work?tab=opps", error ? { error: errorCode(error.message) } : { ok: data?.duplicate ? "duplicate" : "created" });
}

const editSchema = z.object({
  id: z.uuid(), version: z.coerce.number().int().positive(), description: z.string().trim().min(1).max(1000),
  quantity: qty, ...money, nextAction: opt(300), nextDate: day, noNextReason: opt(300),
});

export async function updateOpportunity(f: FormData) {
  const p = editSchema.safeParse(Object.fromEntries(
    ["id", "version", "description", "quantity", "value", "currency", "nextAction", "nextDate", "noNextReason"]
      .map((k) => [k, field(f, k)])));
  if (!p.success) back(backTo(f), { field: fieldError(p.error.issues, DATE_FIELDS) });
  const v = p.data!;
  if (v.value != null && !v.currency) back(backTo(f), { field: { field: "currency", problem: "required" } });
  const sb = await supabaseServer();
  const { error } = await sb.rpc("update_opportunity", {
    p_id: v.id, p_version: v.version, p_source_message_id: null,
    p_patch: {
      description: v.description, quantity: v.quantity, value: v.value, currency: v.value == null ? null : v.currency,
      next_action: v.nextAction, next_action_date: v.nextAction ? v.nextDate : null, no_next_reason: v.nextAction ? null : v.noNextReason,
    },
  });
  back(backTo(f), error ? { error: errorCode(error.message) } : { ok: "updated" });
}

const stageSchema = z.object({
  id: z.uuid(), version: z.coerce.number().int().positive(),
  stage: z.enum(["identified", "qualified", "quotation", "negotiation", "won", "lost"]), reason: opt(500), outcome: opt(500),
  nextAction: opt(300), nextDate: day,
});

export async function moveStage(f: FormData) {
  const p = stageSchema.safeParse({
    id: field(f, "id"), version: field(f, "version"), stage: field(f, "stage"), reason: field(f, "reason"), outcome: field(f, "outcome"),
    nextAction: field(f, "nextAction"), nextDate: field(f, "nextDate"),
  });
  if (!p.success) back(backTo(f), { field: fieldError(p.error.issues, DATE_FIELDS) });
  const v = p.data!;
  const sb = await supabaseServer();
  let version = v.version;
  // The stage form also carries the next action, so one step is enough (active stages require one).
  if (v.nextAction && !["won", "lost"].includes(v.stage)) {
    const upd = await sb.rpc("update_opportunity", {
      p_id: v.id, p_version: version, p_source_message_id: null,
      p_patch: { next_action: v.nextAction, next_action_date: v.nextDate, no_next_reason: null },
    });
    if (upd.error) back(backTo(f), { error: errorCode(upd.error.message) });
    version = Number((upd.data as { version?: number } | null)?.version ?? version + 1);
  }
  const { error } = await sb.rpc("set_opportunity_stage", {
    p_id: v.id, p_version: version, p_stage: v.stage, p_reason: v.reason, p_outcome: v.outcome,
  });
  back(backTo(f), error ? { error: errorCode(error.message) } : { ok: "updated" });
}

// ───────────── requests (Phase 5) ─────────────

const REQ_BACK = "/work?tab=requests";
const requestSchema = z.object({
  key: z.uuid(), kind: z.enum(["order", "service", "collection", "idea"]), account: z.union([z.uuid(), z.literal("")]),
  title: z.string().trim().min(1).max(500), ...money, promised: day,
});

export async function createRequest(f: FormData) {
  const p = requestSchema.safeParse(Object.fromEntries(
    ["key", "kind", "account", "title", "value", "currency", "promised"].map((k) => [k, field(f, k)])));
  if (!p.success) back(REQ_BACK, { field: fieldError(p.error.issues, ["promised"]) });
  const v = p.data!;
  if (v.kind !== "idea" && !v.account) back(REQ_BACK, { field: { field: "account", problem: "required" } });
  if (v.kind === "collection") {
    if (!v.value) back(REQ_BACK, { field: { field: "value", problem: "required" } });
    if (!v.promised) back(REQ_BACK, { field: { field: "promised", problem: "required" } });
  }
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("create_request", {
    p_source_message_id: null, p_key: v.key, p_kind: v.kind, p_title: v.title, p_account_id: v.account || null,
    p_details: {}, p_amount: v.kind === "collection" ? v.value : null,
    p_currency: v.kind === "collection" ? (v.currency ?? "EGP") : null, p_promised_on: v.kind === "collection" ? v.promised : null,
  });
  back(REQ_BACK, error ? { error: errorCode(error.message) } : { ok: data?.duplicate ? "req_duplicate" : "req_created" });
}

const requestActionSchema = z.object({
  id: z.uuid(), version: z.coerce.number().int().positive(), action: z.enum(["assign", "start", "complete", "reject"]),
  note: opt(500), owner: z.union([z.uuid(), z.literal("")]),
});

export async function requestAction(f: FormData) {
  const p = requestActionSchema.safeParse(Object.fromEntries(["id", "version", "action", "note", "owner"].map((k) => [k, field(f, k)])));
  if (!p.success) back(REQ_BACK, { error: "invalid" });
  const v = p.data!;
  if (v.action === "reject" && !v.note) back(REQ_BACK, { field: { field: "note", problem: "required" } });
  if (v.action === "assign" && !v.owner) back(REQ_BACK, { field: { field: "owner", problem: "required" } });
  const sb = await supabaseServer();
  const { error } = await sb.rpc("request_action", {
    p_id: v.id, p_version: v.version, p_action: v.action, p_note: v.note, p_owner: v.owner || null,
  });
  back(REQ_BACK, error ? { error: errorCode(error.message) } : { ok: `req_${v.action}` });
}
