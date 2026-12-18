import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { aiMissingSettings } from "./failures";
import { assistantHealth, type Health } from "./health";

/** Assistant health for admins (RLS: failures and usage are admin-only). */
export async function loadAssistantHealth(sb: SupabaseClient): Promise<Health> {
  const since = new Date(Date.now() - 7 * 24 * 3600_000).toISOString();
  const [failures, success] = await Promise.all([
    sb.from("ai_failures").select("reason, created_at").gte("created_at", since).order("created_at", { ascending: false }).limit(1000),
    sb.from("ai_usage").select("created_at").eq("status", "settled").order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  return assistantHealth({
    missing: aiMissingSettings(),
    failures: (failures.data ?? []) as { reason: string; created_at: string }[],
    lastSuccessAt: (success.data as { created_at: string } | null)?.created_at ?? null,
  });
}
