"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabase/server";

// Authorization is enforced in the database functions; these only validate input.
const KNOWN = ["forbidden", "stale_version", "invalid", "not_found", "not_editable"] as const;
export type KnowledgeError = (typeof KNOWN)[number] | "failed";
const errorCode = (message: string): KnowledgeError => KNOWN.find((k) => message.includes(k)) ?? "failed";

const correctSchema = z.object({
  id: z.uuid(),
  title: z.string().trim().min(1).max(200),
  content: z.string().trim().min(1).max(4000),
});

export async function correctKnowledge(
  _: unknown, formData: FormData,
): Promise<{ ok: boolean; error?: KnowledgeError; unchanged?: boolean }> {
  const parsed = correctSchema.safeParse({
    id: formData.get("id"), title: formData.get("title"), content: formData.get("content"),
  });
  if (!parsed.success) return { ok: false, error: "invalid" };
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("correct_knowledge", {
    p_id: parsed.data.id, p_title: parsed.data.title, p_content: parsed.data.content,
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
