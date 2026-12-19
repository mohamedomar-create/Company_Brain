import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";

/**
 * Why the assistant could not help. Stored as a code; the admin sees it in plain words (lib/i18n aiReasons).
 *   not_configured  provider settings missing on the server
 *   budget          this month's AI budget is used up
 *   reserve_failed  the budget ledger could not be reached
 *   timeout | network | invalid_output | http_<status>  the provider call failed
 */
export type AiFailure = "not_configured" | "budget" | "reserve_failed" | "timeout" | "network" | "invalid_output" | `http_${number}` | "error";

/** Names (never values) of the provider settings that are missing. Empty when the assistant is set up. */
export function aiMissingSettings(): string[] {
  const e = env();
  return [
    !e.AI_API_KEY && "AI_API_KEY",
    !e.AI_BASE_URL && "AI_BASE_URL",
    !e.AI_MODEL && "AI_MODEL",
    e.AI_PRICE_INPUT_USD_PER_M === undefined && "AI_PRICE_INPUT_USD_PER_M",
    e.AI_PRICE_OUTPUT_USD_PER_M === undefined && "AI_PRICE_OUTPUT_USD_PER_M",
  ].filter((x): x is string => !!x);
}

/** Record one fallback. Never throws: a logging problem must not break the reply. */
export async function recordAiFailure(
  sb: SupabaseClient, ctx: { workspaceId: string; userId: string }, purpose: string, reason: AiFailure,
): Promise<void> {
  try {
    await sb.rpc("ai_log_failure", {
      p_server_secret: env().BRAIN_SERVER_SECRET, p_workspace_id: ctx.workspaceId, p_user_id: ctx.userId,
      p_purpose: purpose, p_reason: reason,
    });
  } catch {
    // ignore
  }
}
