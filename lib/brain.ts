import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { answer } from "@/lib/ai/answer";
import { aiConfig } from "@/lib/ai/config";
import { interpret } from "@/lib/ai/interpret";
import { isQuestion, noteTitle, parseCommand } from "@/lib/domain/chat";
import type { Lang } from "@/lib/i18n";
import { sourceCard } from "@/lib/knowledge/answer";
import { searchKnowledge } from "@/lib/knowledge/search";
import type { KnowledgeHit, SourceCard } from "@/lib/knowledge/types";

export type ReplyCard =
  | { type: "knowledge_draft"; id: string; title: string; status?: "draft" | "published"; kind?: string }
  | SourceCard
  | { type: "ai_unavailable"; reason: string };
export type BrainOutput = { status: "done" | "failed"; content: string; meta: { cards?: ReplyCard[]; retry?: boolean; ai?: boolean } };
type Ctx = { workspaceId: string; userId: string; uiLang: Lang };

const T = {
  ar: {
    saved: (title: string) => `تمام، حفظت المعلومة دي كمسودة: «${title}». هتفضل خاصة بيك لحد ما تتراجع وتتنشر.`,
    published: (title: string) => `تمام، سجلت المعلومة ونشرتها للشركة: «${title}».`,
    policy: (title: string) => `سجلت السياسة كمسودة: «${title}». مش هتتطبق غير لما الأدمن يعتمدها.`,
    dup: (title: string) => `المعلومة دي متسجلة قبل كده: «${title}».`,
    help: "تقدر تكتب «سجل معلومة: …» وأنا أحفظها، أو تسأل سؤال أو تكتب «ابحث: …» وأنا أدور في المعلومات المسجلة. المهام والفرص جاية في مرحلة جاية.",
    later: "الجزء ده لسه بيتجهز وهيكون متاح قريب. دلوقتي تقدر تسجل معلومات وتسأل عنها.",
    off: "المساعد الذكي مش متاح دلوقتي. تقدر تكتب «سجل معلومة: …» أو «ابحث: …».",
    budget: "وصلنا لحد ميزانية الذكاء الاصطناعي الشهر ده. الحفظ والبحث اليدوي («سجل معلومة: …» و«ابحث: …») لسه شغالين.",
    error: "ماقدرتش أفهم الرسالة دلوقتي. جرب تاني، أو اكتب «سجل معلومة: …».",
    saveFailed: "ماقدرتش أحفظ المعلومة. جرب تاني.",
    searchFailed: "ماقدرتش أدور دلوقتي. جرب تاني.",
    none: "مفيش معلومة مسجلة عن ده لحد دلوقتي. لو تعرفها، اكتب «سجل معلومة: …».",
    found: "دي المعلومات المسجلة اللي ليها علاقة:",
    draft: "مسودة",
    unverified: "غير مؤكدة",
  },
  en: {
    saved: (title: string) => `Done — saved as a draft note: “${title}”. It stays private to you until reviewed and published.`,
    published: (title: string) => `Done — saved and published to the company: “${title}”.`,
    policy: (title: string) => `Saved as a policy draft: “${title}”. It is not in force until an admin approves it.`,
    dup: (title: string) => `That note was already saved: “${title}”.`,
    help: "Write “note: …” and I'll save it, or ask a question or write “search: …” and I'll look through what's recorded. Tasks and opportunities come in a later stage.",
    later: "That part is still being built. For now you can save notes and ask about them.",
    off: "The AI assistant is unavailable right now. Write “note: …” or “search: …”.",
    budget: "This month's AI budget is used up. Manual saving and searching (“note: …”, “search: …”) still work.",
    error: "I couldn't process that right now. Try again, or write “note: …”.",
    saveFailed: "I couldn't save the note. Please try again.",
    searchFailed: "I couldn't search right now. Please try again.",
    none: "Nothing is recorded about that yet. If you know it, write “note: …”.",
    found: "Here is what's recorded about that:",
    draft: "draft",
    unverified: "unverified",
  },
};

/** Arabic script present → reply in Arabic, otherwise follow the UI language. */
function replyLang(text: string, uiLang: Lang): Lang {
  return /[؀-ۿ]/.test(text) ? "ar" : /[A-Za-z]/.test(text) ? "en" : uiLang;
}

async function saveNote(
  sb: SupabaseClient, messageId: string, title: string, content: string, kind: "observation" | "policy_draft", lang: Lang, ai: boolean,
): Promise<BrainOutput> {
  const s = T[lang];
  const { data, error } = await sb.rpc("save_knowledge_draft", {
    p_source_message_id: messageId, p_title: title, p_content: content, p_kind: kind,
  });
  if (error || !data) return { status: "failed", content: s.saveFailed, meta: { retry: true, ai } };
  const msg = data.duplicate ? s.dup : data.kind === "policy_draft" ? s.policy : data.status === "published" ? s.published : s.saved;
  return {
    status: "done",
    content: msg(data.title),
    meta: { ai, cards: [{ type: "knowledge_draft", id: data.id, title: data.title, status: data.status, kind: data.kind }] },
  };
}

const sep = { ar: "، ", en: ", " };

/** Deterministic answer: list the permitted matching records with a short excerpt each. */
function listSources(hits: KnowledgeHit[], lang: Lang, ai = false): BrainOutput {
  const s = T[lang];
  const lines = hits.map((h) => {
    const flags = [h.status === "draft" ? s.draft : null, h.verification === "unverified" ? s.unverified : null].filter(Boolean);
    const excerpt = h.content.length > 160 ? h.content.slice(0, 159) + "…" : h.content;
    return `• ${h.title} (${h.observed_at.slice(0, 10)}${flags.map((f) => sep[lang] + f).join("")}): ${excerpt}`;
  });
  return { status: "done", content: [s.found, ...lines].join("\n"), meta: { ai, cards: hits.map(sourceCard) } };
}

const abstain = (lang: Lang, ai = false): BrainOutput => ({ status: "done", content: T[lang].none, meta: { ai } });

/** Answer from permitted sources only: AI synthesis when available, otherwise the source list. */
async function answerFrom(sb: SupabaseClient, ctx: Ctx, question: string, hits: KnowledgeHit[], lang: Lang): Promise<BrainOutput> {
  if (!aiConfig()) return listSources(hits, lang);
  const r = await answer(sb, ctx, question, hits);
  if (!r.ok) return listSources(hits, lang); // budget/error: still show the evidence, never a guess
  if (!r.value.found) return abstain(lang, true);
  return { status: "done", content: r.value.text, meta: { ai: true, cards: r.value.cited.map(sourceCard) } };
}

export async function handleMessage(sb: SupabaseClient, ctx: Ctx, messageId: string, text: string): Promise<BrainOutput> {
  const lang = replyLang(text, ctx.uiLang);
  const s = T[lang];

  // 1. Deterministic commands: no model, no cost.
  const cmd = parseCommand(text);
  if (cmd?.type === "note") return saveNote(sb, messageId, noteTitle(cmd.content), cmd.content, "observation", lang, false);
  if (cmd?.type === "policy") return saveNote(sb, messageId, noteTitle(cmd.content), cmd.content, "policy_draft", lang, false);
  if (cmd?.type === "help") return { status: "done", content: s.help, meta: {} };
  if (cmd?.type === "later") return { status: "done", content: s.later, meta: {} };
  if (cmd?.type === "search") {
    const hits = await searchKnowledge(sb, cmd.query);
    if (!hits) return { status: "failed", content: s.searchFailed, meta: { retry: true } };
    return hits.length ? listSources(hits, lang) : abstain(lang);
  }

  // 2. Questions: keyword search first (free). With hits, answer only from them.
  const question = isQuestion(text);
  if (question) {
    const hits = await searchKnowledge(sb, text);
    if (!hits) return { status: "failed", content: s.searchFailed, meta: { retry: true } };
    if (hits.length) return answerFrom(sb, ctx, text, hits, lang);
    if (!aiConfig()) return abstain(lang);
  }

  // 3. One economical model call, behind the budget guard.
  const r = await interpret(sb, ctx, text);
  if (!r.ok) {
    if (question) return abstain(lang); // already searched: nothing recorded
    // Without the AI, a short message like "dpc" or "مستشفى النيل" is most likely a lookup: show matches if any.
    const hits = text.length <= 200 ? await searchKnowledge(sb, text) : null;
    if (hits?.length) return listSources(hits, lang);
    if (hits && text.trim().split(/\s+/).length <= 3) return abstain(lang); // a lookup word, not a statement
    const content = r.reason === "off" ? s.off : r.reason === "budget" ? s.budget : s.error;
    return {
      status: r.reason === "error" ? "failed" : "done",
      content,
      meta: { retry: r.reason === "error", cards: [{ type: "ai_unavailable", reason: r.reason }] },
    };
  }
  const v = r.value;
  if (v.intent === "knowledge.capture" && v.note_content?.trim()) {
    const content = v.note_content.trim();
    return saveNote(sb, messageId, noteTitle(v.note_title?.trim() || content), content, "observation", lang, true);
  }
  if (v.intent === "knowledge.question") {
    const query = v.search_query?.trim() || text;
    const hits = query === text && question ? [] : await searchKnowledge(sb, query);
    if (!hits) return { status: "failed", content: s.searchFailed, meta: { retry: true, ai: true } };
    return hits.length ? answerFrom(sb, ctx, text, hits, lang) : abstain(lang, true);
  }
  return { status: "done", content: v.reply.trim(), meta: { ai: true } };
}
