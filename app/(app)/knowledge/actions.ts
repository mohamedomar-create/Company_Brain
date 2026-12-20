"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabase/server";

// Authorization is enforced in the database functions; these only validate input.
const KNOWN = ["forbidden", "stale_version", "invalid", "not_found", "not_editable", "pending_change", "use_approve_policy"] as const;
export type KnowledgeError = (typeof KNOWN)[number] | "failed";
const errorCode = (message: string): KnowledgeError => KNOWN.find((k) => message.includes(k)) ?? "failed";

// The text is the fact; the database makes the title from it (no separate title field).
const correctSchema = z.object({
  id: z.uuid(),
  content: z.string().trim().min(1).max(4000),
});

export async function correctKnowledge(
  _: unknown, formData: FormData,
): Promise<{ ok: boolean; error?: KnowledgeError; unchanged?: boolean }> {
  const parsed = correctSchema.safeParse({
    id: formData.get("id"), content: formData.get("content"),
  });
  if (!parsed.success) return { ok: false, error: "invalid" };
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("correct_knowledge", {
    p_id: parsed.data.id, p_title: "", p_content: parsed.data.content,
  });
  if (error || !data) return { ok: false, error: errorCode(error?.message ?? "") };
  if (!data.changed) return { ok: true, unchanged: true };
  revalidatePath("/knowledge");
  redirect(`/knowledge?item=${data.id}`);
}

const reviewSchema = z.object({
  id: z.uuid(),
  action: z.enum(["publish", "verify", "unverify", "approve_policy", "archive", "restore"]),
});

export async function reviewKnowledge(formData: FormData) {
  const { id, action } = reviewSchema.parse({ id: formData.get("id"), action: formData.get("action") });
  const sb = await supabaseServer();
  const { error } = await sb.rpc("review_knowledge", { p_id: id, p_action: action });
  revalidatePath("/knowledge");
  if (formData.get("back") === "/dashboard") {
    revalidatePath("/dashboard");
    redirect(`/dashboard?${error ? `error=${errorCode(error.message)}` : "ok=updated"}#decide`);
  }
  redirect(`/knowledge?item=${id}${error ? `&error=${errorCode(error.message)}` : ""}`);
}

const bulkSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(100),
  action: z.enum(["publish", "archive", "verify"]),
});
const SKIP = ["use_approve_policy", "not_draft", "not_published", "forbidden"] as const;

/** Item 20: publish / archive / confirm several notes at once; each goes through the same rules as one. */
export async function reviewBulk(formData: FormData) {
  const back = String(formData.get("back") ?? "/knowledge").startsWith("/knowledge") ? String(formData.get("back") ?? "/knowledge") : "/knowledge";
  const glue = back.includes("?") ? "&" : "?";
  const p = bulkSchema.safeParse({ ids: formData.getAll("ids"), action: formData.get("action") });
  if (!p.success) redirect(`${back}${glue}bulk=none#review`);
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("review_bulk", { p_ids: p.data!.ids, p_action: p.data!.action });
  revalidatePath("/knowledge");
  revalidatePath("/dashboard");
  if (error || !data) redirect(`${back}${glue}bulk=failed#review`);
  const skipped = (data.skipped as { reason: string }[]).map((x) => SKIP.find((k) => x.reason.includes(k)) ?? "other");
  const qs = new URLSearchParams({ bulk: "done", n: String(data.done), skip: skipped.join(",") });
  redirect(`${back}${glue}${qs}#review`);
}
