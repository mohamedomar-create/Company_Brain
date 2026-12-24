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
  /** How many of the question's words this item contains (from search_knowledge). */
  hits?: number;
  terms?: number;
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
  /** Who recorded it (display name), shown on the compact source card. */
  who?: string;
};

export const MAX_SNIPPETS = 5;
export const MAX_SNIPPET_CHARS = 600;
