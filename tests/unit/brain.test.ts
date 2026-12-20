import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { t } from "@/lib/i18n";
import type { KnowledgeHit } from "@/lib/knowledge/types";

const ai = vi.hoisted(() => ({ on: false, interpret: vi.fn(), answer: vi.fn() }));
vi.mock("@/lib/ai/config", () => ({ aiConfig: () => (ai.on ? { model: "m" } : null) }));
vi.mock("@/lib/ai/interpret", () => ({ interpret: ai.interpret }));
vi.mock("@/lib/ai/answer", () => ({ answer: ai.answer }));
vi.mock("@/lib/env", () => ({ env: () => ({ BRAIN_SERVER_SECRET: "test-secret" }) }));

const { handleMessage } = await import("@/lib/brain");

const hit = (n: number, over: Partial<KnowledgeHit> = {}): KnowledgeHit => ({
  id: `id-${n}`, title: `مستشفى ${n}`, content: `محتوى ${n}`, kind: "observation", status: "published",
  verification: "unverified", observed_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z",
  corrected: false, author_name: "A", ...over,
});

function fakeSb(results: { search?: KnowledgeHit[] | null; save?: Record<string, unknown> } = {}) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const sb = {
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      if (fn === "search_knowledge") return results.search === null ? { data: null, error: { message: "x" } } : { data: results.search ?? [], error: null };
      if (fn === "save_knowledge_draft") return { data: results.save ?? { id: "n1", title: args.p_title, status: "draft", kind: args.p_kind, duplicate: false }, error: null };
      return { data: null, error: { message: "unexpected" } };
    }),
    // No open clarification: every table read returns no rows.
    from: () => {
      const b: Record<string, unknown> = {};
      for (const op of ["select", "eq", "gt", "order", "limit"]) b[op] = () => b;
      b.maybeSingle = async () => ({ data: null, error: null });
      return b;
    },
  } as unknown as SupabaseClient;
  return { sb, calls };
}
const ctx = { workspaceId: "w", userId: "u", uiLang: "ar" as const };

beforeEach(() => {
  ai.on = false; ai.interpret.mockReset(); ai.answer.mockReset();
  // Like the real helpers with no provider configured.
  ai.interpret.mockResolvedValue({ ok: false, reason: "off" });
  ai.answer.mockResolvedValue({ ok: false, reason: "off" });
});

describe("manual mode (no AI provider)", () => {
  it("answers a question from permitted sources with source cards", async () => {
    const { sb, calls } = fakeSb({ search: [hit(1, { status: "draft" })] });
    const out = await handleMessage(sb, ctx, "m1", "مستشفى النيل بتدفع بعد قد إيه؟");
    expect(calls.map((c) => c.fn)).toEqual(["search_knowledge", "note_used"]);
    expect(ai.answer).toHaveBeenCalledTimes(1); // tried, and its failure is recorded inside
    expect(out.content).toContain("محتوى ١");
    expect(out.content).toContain("مسودة");
    expect(out.meta.cards).toEqual([expect.objectContaining({ type: "knowledge_source", id: "id-1" })]);
    expect(ai.interpret).not.toHaveBeenCalled();
  });

  it("leads with a one-line answer and drops a weaker match (مستشفى الامل, not النيل)", async () => {
    const amal = hit(1, { title: "مستشفى الأمل بتدفع بعد 45 يوم", content: "مستشفى الأمل بتدفع بعد 45 يوم", hits: 3, terms: 3,
      observed_at: "2026-12-17T09:00:00Z" });
    const nile = hit(2, { title: "مستشفى النيل بتدفع بعد 60 يوم", content: "مستشفى النيل بتدفع بعد 60 يوم", hits: 2, terms: 3 });
    const { sb, calls } = fakeSb({ search: [amal, nile] });
    const out = await handleMessage(sb, ctx, "m1", "مستشفى الامل بتدفع بعد قد ايه؟");
    // Item 21: the note the answer rests on counts one use; the weaker one does not.
    expect(calls.find((c) => c.fn === "note_used")?.args).toEqual({ p_ids: ["id-1"] });
    expect(out.content).toBe("مستشفى الأمل بتدفع بعد ٤٥ يوم — مسجلة ١٧ ديسمبر، غير مؤكدة");
    expect(out.content.split("\n")).toHaveLength(1);
    expect(out.meta.cards).toEqual([expect.objectContaining({ id: "id-1" })]);
    // The AI, when on, only ever sees the best match.
    expect(ai.answer.mock.calls[0][3]).toEqual([amal]);
  });

  it("lists equally good matches one line each", async () => {
    const a = hit(1, { hits: 2, terms: 2 }), b = hit(2, { hits: 2, terms: 2 }), c = hit(3, { hits: 1, terms: 2 });
    const { sb } = fakeSb({ search: [a, b, c] });
    const out = await handleMessage(sb, ctx, "m1", "مستشفى بتدفع امتى؟");
    expect(out.content.split("\n")).toHaveLength(3);
    expect(out.meta.cards?.map((x) => (x as { id: string }).id)).toEqual(["id-1", "id-2"]);
  });

  it("abstains when nothing is recorded", async () => {
    const { sb } = fakeSb({ search: [] });
    const out = await handleMessage(sb, ctx, "m1", "سعر جهاز الرنين كام؟");
    expect(out.content).toContain("مفيش معلومة مسجلة");
    expect(out.meta.cards).toBeUndefined();
  });

  it("search command lists results without AI", async () => {
    const { sb, calls } = fakeSb({ search: [hit(1), hit(2)] });
    const out = await handleMessage(sb, { ...ctx, uiLang: "en" }, "m1", "search: Nile");
    expect(calls[0]).toEqual({ fn: "search_knowledge", args: { p_query: "Nile", p_limit: 5 } });
    expect(out.meta.cards).toHaveLength(2);
  });

  it("reports a failed search as retryable", async () => {
    const { sb } = fakeSb({ search: null });
    const out = await handleMessage(sb, ctx, "m1", "إيه خبرتنا مع المورد ده؟");
    expect(out).toMatchObject({ status: "failed", meta: { retry: true } });
  });

  it("searches short keyword messages when the AI is unavailable", async () => {
    const { sb, calls } = fakeSb({ search: [hit(1)] });
    ai.interpret.mockResolvedValue({ ok: false, reason: "off" });
    const out = await handleMessage(sb, { ...ctx, uiLang: "en" }, "m1", "dpc");
    expect(calls.filter((c) => c.fn === "search_knowledge").map((c) => c.args.p_query)).toEqual(["dpc"]);
    expect(out.meta.cards).toEqual([expect.objectContaining({ type: "knowledge_source", id: "id-1" })]);
  });

  it("says nothing is recorded when a lookup word finds nothing", async () => {
    const { sb } = fakeSb({ search: [] });
    ai.interpret.mockResolvedValue({ ok: false, reason: "off" });
    const out = await handleMessage(sb, ctx, "m1", "الفيفو");
    expect(out.content).toContain("مفيش معلومة مسجلة");
  });

  it("keeps the AI-unavailable message for statements that match nothing", async () => {
    const { sb } = fakeSb({ search: [] });
    ai.interpret.mockResolvedValue({ ok: false, reason: "off" });
    const out = await handleMessage(sb, ctx, "m1", "العميل كان مبسوط جداً من الزيارة");
    expect(out.meta.cards).toEqual([{ type: "ai_unavailable", reason: "off" }]);
  });

  it("saves policy drafts and says they need approval", async () => {
    const { sb, calls } = fakeSb();
    const out = await handleMessage(sb, ctx, "m1", "سجل سياسة: الخصم الأقصى ٧٪");
    expect(calls[0].args.p_kind).toBe("policy_draft");
    expect(out.content).toContain("يعتمدها");
  });

  it("tells an admin the note was published", async () => {
    const { sb } = fakeSb({ save: { id: "n1", title: "t", status: "published", kind: "observation", duplicate: false } });
    const out = await handleMessage(sb, ctx, "m1", "سجل معلومة: مستشفى النيل بتدفع بعد ٦٠ يوم");
    expect(out.content).toContain("نشرتها");
  });

  it("every save reply states the publishing rule exactly as Settings shows it", async () => {
    const rule = t("ar").pubRule;
    const cases: [Record<string, unknown>, string, string][] = [
      [{ id: "n", title: "t", status: "published", kind: "observation", duplicate: false }, "سجل معلومة: أ", rule[0]],
      [{ id: "n", title: "t", status: "draft", kind: "observation", duplicate: false }, "سجل معلومة: ب", rule[1]],
      [{ id: "n", title: "t", status: "draft", kind: "policy_draft", duplicate: false }, "سجل سياسة: ج", rule[2]],
    ];
    for (const [save, text, line] of cases) {
      const out = await handleMessage(fakeSb({ save }).sb, ctx, "m1", text);
      expect(out.content).toContain(line);
    }
  });
});

describe("AI mode", () => {
  beforeEach(() => { ai.on = true; });

  it("answers with only the cited sources", async () => {
    const { sb } = fakeSb({ search: [hit(1), hit(2)] });
    ai.answer.mockResolvedValue({ ok: true, value: { found: true, text: "بتدفع بعد ٦٠ يوم.", cited: [hit(2)] } });
    const out = await handleMessage(sb, ctx, "m1", "مستشفى النيل بتدفع بعد قد إيه؟");
    expect(out.content).toBe("بتدفع بعد ٦٠ يوم. — مسجلة ١ ديسمبر، غير مؤكدة");
    expect(out.meta.cards).toEqual([expect.objectContaining({ id: "id-2" })]);
    expect(ai.interpret).not.toHaveBeenCalled();
  });

  it("abstains when the model finds no answer in the sources", async () => {
    const { sb } = fakeSb({ search: [hit(1)] });
    ai.answer.mockResolvedValue({ ok: true, value: { found: false, text: "x", cited: [] } });
    const out = await handleMessage(sb, ctx, "m1", "مستشفى النيل بتدفع بعد قد إيه؟");
    expect(out.content).toContain("مفيش معلومة مسجلة");
  });

  it("falls back to the source list when the answer call fails", async () => {
    const { sb } = fakeSb({ search: [hit(1)] });
    ai.answer.mockResolvedValue({ ok: false, reason: "error" });
    const out = await handleMessage(sb, ctx, "m1", "مستشفى النيل بتدفع بعد قد إيه؟");
    expect(out.content).toContain("محتوى ١");
    expect(out.status).toBe("done");
  });

  it("uses the model's search query when the literal question finds nothing", async () => {
    const { sb, calls } = fakeSb({ search: [] });
    ai.interpret.mockResolvedValue({ ok: true, value: { intent: "knowledge.question", search_query: "Nile Hospital payment", note_title: null, note_content: null, reply: "." } });
    const out = await handleMessage(sb, ctx, "m1", "مستشفى النيل بتدفع امتى؟");
    expect(calls.map((c) => c.args.p_query)).toEqual(["مستشفى النيل بتدفع امتى؟", "Nile Hospital payment"]);
    expect(out.content).toContain("مفيش معلومة مسجلة");
    expect(ai.answer).not.toHaveBeenCalled();
  });
});

describe("the reply language never switches", () => {
  it("a Latin word in an Arabic conversation gets an Arabic reply", async () => {
    const { sb } = fakeSb({ search: [] });
    const out = await handleMessage(sb, ctx, "m1", "dpc");
    expect(out.content).toMatch(/[\u0600-\u06FF]/);
    expect(out.content).not.toMatch(/Nothing is recorded|unavailable/);
  });
  it("an English-language member gets English even when typing Arabic", async () => {
    const { sb } = fakeSb({ search: [] });
    const out = await handleMessage(sb, { ...ctx, uiLang: "en" }, "m1", "سعر جهاز الرنين كام؟");
    expect(out.content).toContain("Nothing is recorded");
  });
});

describe("assistant fallbacks are recorded", () => {
  it("an unanswered question with no provider is logged as not_configured", async () => {
    const { sb, calls } = fakeSb({ search: [] });
    await handleMessage(sb, ctx, "m1", "سعر جهاز الرنين كام؟");
    expect(calls.find((c) => c.fn === "ai_log_failure")?.args).toMatchObject({ p_reason: "not_configured", p_purpose: "chat.interpret" });
  });
});
