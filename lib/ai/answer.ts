import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ANSWER_SYSTEM, answerJsonSchema, answerOutput, answerPrompt, citedSources } from "@/lib/knowledge/answer";
import type { KnowledgeHit } from "@/lib/knowledge/types";
import { budgetedCall, type AiResult } from "./budgeted";

/** Second, bounded call: synthesise an answer from ≤5 permitted snippets and cite them. */
export async function answer(
  sb: SupabaseClient,
  ctx: { workspaceId: string; userId: string },
  question: string,
  hits: KnowledgeHit[],
): Promise<AiResult<{ found: boolean; text: string; cited: KnowledgeHit[] }>> {
  const { user, refs } = answerPrompt(question, hits);
  const r = await budgetedCall(sb, ctx, {
    purpose: "knowledge.answer", system: ANSWER_SYSTEM, user,
    schemaName: "knowledge_answer", schema: answerJsonSchema, output: answerOutput,
  });
  if (!r.ok) return r;
  const cited = citedSources(r.value, refs);
  if (cited === null) return { ok: false, reason: "error" }; // invented or missing citation: do not show it
  return { ok: true, value: { found: r.value.found && cited.length > 0, text: r.value.answer.trim(), cited } };
}
