import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MAX_SNIPPETS, type KnowledgeHit } from "./types";

/** Permission-aware keyword search (RLS + workspace in SQL). Returns [] on blank or unmatched queries. */
export async function searchKnowledge(sb: SupabaseClient, query: string): Promise<KnowledgeHit[] | null> {
  const { data, error } = await sb.rpc("search_knowledge", { p_query: query.slice(0, 500), p_limit: MAX_SNIPPETS });
  if (error) return null;
  return (data ?? []) as KnowledgeHit[];
}
