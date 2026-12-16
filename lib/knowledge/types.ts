/** A row from public.search_knowledge (already permission-filtered by RLS and workspace). */
export type KnowledgeHit = {
  id: string;
  title: string;
  content: string;
  kind: "observation" | "experience" | "policy_draft" | "policy" | "document_excerpt";
  status: "draft" | "published";
  verification: "unverified" | "verified";
  observed_at: string;
  updated_at: string;
  corrected: boolean;
  author_name: string | null;
};

/** What the chat stores and shows for a source: a reference, never the full content. */
export type SourceCard = {
  type: "knowledge_source";
  id: string;
  title: string;
  date: string;
  kind: KnowledgeHit["kind"];
  status: KnowledgeHit["status"];
  verification: KnowledgeHit["verification"];
};

export const MAX_SNIPPETS = 5;
export const MAX_SNIPPET_CHARS = 600;
