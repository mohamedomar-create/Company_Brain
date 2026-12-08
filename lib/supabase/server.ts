import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { env } from "@/lib/env";

/** Supabase client acting as the signed-in user (RLS applies). */
export async function supabaseServer() {
  const store = await cookies();
  const e = env();
  return createServerClient(e.NEXT_PUBLIC_SUPABASE_URL, e.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (items) => {
        try {
          for (const { name, value, options } of items) store.set(name, value, options);
        } catch {
          // Called from a Server Component: proxy.ts refreshes the session instead.
        }
      },
    },
  });
}

export type Member = {
  userId: string;
  workspaceId: string;
  role: "employee" | "manager" | "admin";
  displayName: string;
  locale: "ar" | "en";
};

/** Current active member, derived from the trusted session. Null when signed out or inactive. */
export async function currentMember(): Promise<Member | null> {
  const sb = await supabaseServer();
  const { data: claims } = await sb.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return null;
  const { data } = await sb
    .from("memberships")
    .select("workspace_id, role, display_name, locale, active")
    .eq("user_id", userId)
    .maybeSingle();
  if (!data || !data.active) return null;
  return {
    userId,
    workspaceId: data.workspace_id,
    role: data.role,
    displayName: data.display_name,
    locale: data.locale,
  };
}
