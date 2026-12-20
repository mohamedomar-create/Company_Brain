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

/** Item 21: a published note nobody has confirmed for 90 days is due for a re-check. */
export const RECHECK_DAYS = 90;
export function needsRecheck(
  n: { status: string; verified_at?: string | null; created_at?: string | null; observed_at?: string | null },
  now: Date,
): boolean {
  if (n.status !== "published") return false;
  const since = n.verified_at ?? n.created_at ?? n.observed_at;
  if (!since) return false;
  return now.getTime() - new Date(since).getTime() > RECHECK_DAYS * 86_400_000;
}
/** The cut-off timestamp for the database query that lists notes due for a re-check. */
export const recheckCutoff = (now: Date) => new Date(now.getTime() - RECHECK_DAYS * 86_400_000).toISOString();

export type ReviewFilter = { kind?: string; author?: string; from?: string; to?: string };
/** Item 20: filter the review queue by type, author and the day it was recorded (Cairo days, inclusive). */
export function filterReview<T extends { kind: string; author_id: string; created_at?: string; observed_at?: string }>(
  items: T[], f: ReviewFilter,
): T[] {
  const day = (iso?: string) => (iso ? new Date(iso).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }) : "");
  return items.filter((i) => {
    const kindOk = !f.kind || i.kind === f.kind || (f.kind === "policy" && i.kind === "policy_draft");
    const d = day(i.created_at ?? i.observed_at);
    return kindOk && (!f.author || i.author_id === f.author) && (!f.from || d >= f.from) && (!f.to || d <= f.to);
  });
}
