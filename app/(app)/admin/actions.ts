"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabase/server";

// Authorization is enforced in the database functions (admin only); these only validate input.
const inviteSchema = z.object({
  email: z.email().max(200),
  displayName: z.string().trim().min(1).max(120),
  role: z.enum(["employee", "manager", "admin"]),
  department: z.string().trim().max(80).optional(),
});

export async function inviteMember(_: unknown, formData: FormData): Promise<{ ok: boolean; error?: string }> {
  const parsed = inviteSchema.safeParse({
    email: formData.get("email"), displayName: formData.get("displayName"),
    role: formData.get("role"), department: formData.get("department") || undefined,
  });
  if (!parsed.success) return { ok: false, error: "invalid" };
  const sb = await supabaseServer();
  const { error } = await sb.rpc("invite_member", {
    p_email: parsed.data.email, p_display_name: parsed.data.displayName,
    p_role: parsed.data.role, p_department: parsed.data.department ?? null,
  });
  if (error) return { ok: false, error: /already|duplicate|unique/i.test(error.message) ? "exists" : "failed" };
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
