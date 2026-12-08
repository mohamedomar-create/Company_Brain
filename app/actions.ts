"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { LANG_COOKIE, parseLang } from "@/lib/i18n";
import { supabaseServer } from "@/lib/supabase/server";

export async function setLanguage(formData: FormData) {
  const lang = parseLang(String(formData.get("lang")));
  (await cookies()).set(LANG_COOKIE, lang, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  const sb = await supabaseServer();
  await sb.rpc("set_my_locale", { p_locale: lang }); // best effort; no-op when signed out
}

export async function logout() {
  const sb = await supabaseServer();
  await sb.auth.signOut();
  redirect("/login");
}
