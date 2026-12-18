import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * The one definition of "awaiting review", used by the dashboard, the Knowledge page and anywhere else a count is
 * shown: every draft the viewer can see (RLS: an admin sees all drafts in the workspace, their own included).
 */
export const awaitingReview = (n: { status: string }) => n.status === "draft";

export const REVIEW_LIMIT = 1000;
export const REVIEW_COLS = "id, title, content, kind, status, verification, author_id, observed_at, created_at, updated_at, supersedes_id";

export async function loadReviewQueue<T extends { status: string }>(sb: SupabaseClient): Promise<T[]> {
  const { data } = await sb.from("knowledge_items").select(REVIEW_COLS).eq("status", "draft")
    .order("created_at", { ascending: false }).limit(REVIEW_LIMIT);
  return ((data ?? []) as unknown as T[]).filter(awaitingReview);
}
