import { describe, expect, it } from "vitest";
import { answerPrompt, citedSources, sourceCard } from "@/lib/knowledge/answer";
import type { KnowledgeHit } from "@/lib/knowledge/types";

export const hit = (n: number, over: Partial<KnowledgeHit> = {}): KnowledgeHit => ({
  id: `00000000-0000-4000-8000-00000000000${n}`, title: `Title ${n}`, content: `Content ${n}`,
  kind: "observation", status: "published", verification: "unverified",
  observed_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z", corrected: false, author_name: "A",
  ...over,
});

describe("answerPrompt", () => {
  it("includes at most 5 snippets, labelled S1…S5, and no record ids", () => {
    const hits = Array.from({ length: 8 }, (_, i) => hit(i));
    const { user, refs } = answerPrompt("question?", hits);
    expect(refs.size).toBe(5);
    expect([...refs.keys()]).toEqual(["S1", "S2", "S3", "S4", "S5"]);
    expect(user.match(/<source /g)).toHaveLength(5);
    expect(user).not.toContain(hits[0].id);
    expect(user).not.toContain("Content 6");
  });

  it("truncates long content and keeps status labels", () => {
    const { user } = answerPrompt("q", [hit(1, { content: "x".repeat(5000), status: "draft", corrected: true })]);
    expect(user.length).toBeLessThan(1000);
    expect(user).toContain("draft");
    expect(user).toContain("corrected");
  });
});

describe("citedSources", () => {
  const { refs } = answerPrompt("q", [hit(1), hit(2)]);
  it("maps cited refs back to the provided records", () => {
    expect(citedSources({ found: true, answer: "a", used_sources: ["S2", "S2"] }, refs)?.map((h) => h.id)).toEqual([hit(2).id]);
  });
  it("rejects invented or missing citations", () => {
    expect(citedSources({ found: true, answer: "a", used_sources: ["S3"] }, refs)).toBeNull();
    expect(citedSources({ found: true, answer: "a", used_sources: [] }, refs)).toBeNull();
  });
  it("returns no sources when the model abstains", () => {
    expect(citedSources({ found: false, answer: "none", used_sources: ["S1"] }, refs)).toEqual([]);
  });
});

describe("sourceCard", () => {
  it("stores a reference, not the content", () => {
    const c = sourceCard(hit(1, { content: "secret detail" }));
    expect(c).toEqual({
      type: "knowledge_source", id: hit(1).id, title: "Title 1", date: "2026-12-01",
      kind: "observation", status: "published", verification: "unverified", who: "A",
    });
  });
});
