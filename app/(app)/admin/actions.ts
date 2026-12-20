"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabase/server";

// Authorization is enforced in the database functions (admin only); these only validate input.
const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(200)),
  displayName: z.string().trim().min(1).max(120),
  role: z.enum(["employee", "manager", "admin"]),
  department: z.string().trim().max(80).optional(),
});
export type InviteError = "email" | "name" | "member" | "open" | "invalid" | "failed";
export type InviteState = { ok: boolean; error?: InviteError } | null;

/** Item 24: says which field is wrong and why — bad email, missing name, already a member, invitation already open. */
export async function inviteMember(_: unknown, formData: FormData): Promise<InviteState> {
  const parsed = inviteSchema.safeParse({
    email: formData.get("email") ?? "", displayName: formData.get("displayName") ?? "",
    role: formData.get("role"), department: formData.get("department") || undefined,
  });
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path[0];
    return { ok: false, error: path === "email" ? "email" : path === "displayName" ? "name" : "invalid" };
  }
  const sb = await supabaseServer();
  const { error } = await sb.rpc("invite_member", {
    p_email: parsed.data.email, p_display_name: parsed.data.displayName,
    p_role: parsed.data.role, p_department: parsed.data.department ?? null,
  });
  if (error) {
    if (/already_member/.test(error.message)) return { ok: false, error: "member" };
    if (/invitations_one_open_per_email|duplicate|unique/i.test(error.message)) return { ok: false, error: "open" };
    return { ok: false, error: "failed" };
  }
  revalidatePath("/admin");
  return { ok: true };
}

export async function setMemberActive(formData: FormData) {
  const userId = z.uuid().parse(formData.get("userId"));
  const active = formData.get("active") === "true";
  const sb = await supabaseServer();
  await sb.rpc("set_member_active", { p_user_id: userId, p_active: active });
  revalidatePath("/admin");
}

export async function revokeInvitation(formData: FormData) {
  const id = z.uuid().parse(formData.get("id"));
  const sb = await supabaseServer();
  await sb.rpc("revoke_invitation", { p_invitation_id: id });
  revalidatePath("/admin");
}

// ───────────── directory: customers and products (admin edits; anyone can add a customer from work) ─────────────

const aliases = z.string().max(2000).transform((v) =>
  [...new Set(v.split(/[,،\n]/).map((a) => a.trim()).filter(Boolean))].slice(0, 20));
const dirSchema = z.object({
  kind: z.enum(["account", "product"]),
  id: z.union([z.uuid(), z.literal("")]),
  name: z.string().trim().min(1).max(200),
  aliases,
  location: z.string().trim().max(200).transform((v) => v || null),
  active: z.boolean(),
});

export async function saveDirectoryEntry(formData: FormData) {
  const get = (k: string) => (formData.get(k) as string | null) ?? "";
  const p = dirSchema.safeParse({
    kind: get("kind"), id: get("id"), name: get("name"), aliases: get("aliases"), location: get("location"),
    active: formData.get("active") === "on" || !formData.has("activeField"),
  });
  if (!p.success) redirect("/admin?dir=invalid#directory");
  const v = p.data!;
  const sb = await supabaseServer();
  const { data, error } = v.kind === "account"
    ? (v.id
      ? await sb.rpc("update_account", { p_id: v.id, p_name: v.name, p_aliases: v.aliases, p_location: v.location })
      : await sb.rpc("create_account", { p_name: v.name, p_aliases: v.aliases, p_location: v.location }))
    : (v.id
      ? await sb.rpc("update_product", { p_id: v.id, p_name: v.name, p_aliases: v.aliases, p_active: v.active })
      : await sb.rpc("create_product", { p_name: v.name, p_aliases: v.aliases }));
  revalidatePath("/admin");
  const result = error ? (/duplicate|unique/i.test(error.message) ? "exists" : "failed") : data?.duplicate ? "exists" : "ok";
  if (formData.get("back") === "/dashboard") {
    revalidatePath("/dashboard");
    redirect(`/dashboard?${result === "failed" ? "error=failed" : "ok=updated"}#lines`);
  }
  redirect(`/admin?dir=${result}#directory`);
}

/** Merges two spellings of the same customer or product: opportunities move to the kept entry and the dropped
 *  name becomes one of its aliases, so chat still recognises it. */
export async function mergeDirectory(formData: FormData) {
  const p = z.object({ kind: z.enum(["account", "product"]), keep: z.uuid(), drop: z.uuid() })
    .safeParse({ kind: formData.get("kind"), keep: formData.get("keep"), drop: formData.get("drop") });
  if (!p.success || p.data.keep === p.data.drop) redirect("/admin?dir=invalid#directory");
  const sb = await supabaseServer();
  const { error } = await sb.rpc("merge_directory", { p_kind: p.data!.kind, p_keep: p.data!.keep, p_drop: p.data!.drop });
  revalidatePath("/admin");
  revalidatePath("/dashboard");
  redirect(`/admin?dir=${error ? "failed" : "merged"}#directory`);
}

/** Item 25: archive or restore a customer or product. Archived entries stay in history and reports but are no
 *  longer matched in chat or offered in pickers; restoring brings them back unchanged. */
export async function setDirectoryActive(formData: FormData) {
  const p = z.object({ kind: z.enum(["account", "product"]), id: z.uuid(), active: z.enum(["true", "false"]) })
    .safeParse({ kind: formData.get("kind"), id: formData.get("id"), active: formData.get("active") });
  if (!p.success) redirect("/admin?dir=invalid#directory");
  const { kind, id } = p.data!;
  const active = p.data!.active === "true";
  const sb = await supabaseServer();
  const { error } = await sb.rpc(kind === "account" ? "set_account_active" : "set_product_active", { p_id: id, p_active: active });
  const failed = !!error;
  revalidatePath("/admin");
  revalidatePath("/work");
  redirect(`/admin?dir=${failed ? "failed" : active ? "restored" : "archived"}#directory`);
}
