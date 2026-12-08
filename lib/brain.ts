import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { interpret } from "@/lib/ai/interpret";
import { noteTitle, parseCommand } from "@/lib/domain/chat";
import type { Lang } from "@/lib/i18n";

export type ReplyCard = { type: "knowledge_draft"; id: string; title: string } | { type: "ai_unavailable"; reason: string };
export type BrainOutput = { status: "done" | "failed"; content: string; meta: { cards?: ReplyCard[]; retry?: boolean; ai?: boolean } };

const T = {
  ar: {
    saved: (title: string) => `تمام، حفظت المعلومة دي كمسودة: «${title}». هتفضل خاصة بيك لحد ما تتراجع وتتنشر.`,
    dup: (title: string) => `المعلومة دي متسجلة قبل كده: «${title}».`,
    help: "تقدر تكتب «سجل معلومة: …» وأنا أحفظها. المهام والفرص جاية في المرحلة الجاية.",
    later: "الجزء ده لسه بيتجهز وهيكون متاح قريب. دلوقتي تقدر تسجل معلومات.",
    off: "المساعد الذكي مش متاح دلوقتي. تقدر تكتب «سجل معلومة: …» وأنا أحفظها على طول.",
    budget: "وصلنا لحد ميزانية الذكاء الاصطناعي الشهر ده. الحفظ اليدوي («سجل معلومة: …») لسه شغال.",
    error: "ماقدرتش أفهم الرسالة دلوقتي. جرب تاني، أو اكتب «سجل معلومة: …».",
    saveFailed: "ماقدرتش أحفظ المعلومة. جرب تاني.",
  },
  en: {
    saved: (title: string) => `Done — saved as a draft note: “${title}”. It stays private to you until reviewed and published.`,
    dup: (title: string) => `That note was already saved: “${title}”.`,
    help: "Write “note: …” and I'll save it. Tasks and opportunities come in the next stage.",
    later: "That part is still being built. For now you can save notes.",
    off: "The AI assistant is unavailable right now. Write “note: …” and I'll save it directly.",
    budget: "This month's AI budget is used up. Manual saving (“note: …”) still works.",
    error: "I couldn't process that right now. Try again, or write “note: …”.",
    saveFailed: "I couldn't save the note. Please try again.",
  },
};

/** Arabic script present → reply in Arabic, otherwise follow the UI language. */
function replyLang(text: string, uiLang: Lang): Lang {
  return /[؀-ۿ]/.test(text) ? "ar" : /[A-Za-z]/.test(text) ? "en" : uiLang;
}

async function saveNote(sb: SupabaseClient, messageId: string, title: string, content: string, lang: Lang, ai: boolean): Promise<BrainOutput> {
  const s = T[lang];
  const { data, error } = await sb.rpc("save_knowledge_draft", {
    p_source_message_id: messageId, p_title: title, p_content: content, p_kind: "observation",
  });
  if (error || !data) return { status: "failed", content: s.saveFailed, meta: { retry: true, ai } };
  return {
    status: "done",
    content: data.duplicate ? s.dup(data.title) : s.saved(data.title),
    meta: { ai, cards: [{ type: "knowledge_draft", id: data.id, title: data.title }] },
  };
}

export async function handleMessage(
  sb: SupabaseClient,
  ctx: { workspaceId: string; userId: string; uiLang: Lang },
  messageId: string,
  text: string,
): Promise<BrainOutput> {
  const lang = replyLang(text, ctx.uiLang);
  const s = T[lang];

  // 1. Deterministic commands: no model, no cost.
  const cmd = parseCommand(text);
  if (cmd?.type === "note") return saveNote(sb, messageId, noteTitle(cmd.content), cmd.content, lang, false);
  if (cmd?.type === "help") return { status: "done", content: s.help, meta: {} };
  if (cmd?.type === "later") return { status: "done", content: s.later, meta: {} };

  // 2. One economical model call, behind the budget guard.
  const r = await interpret(sb, ctx, text);
  if (!r.ok) {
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
    return saveNote(sb, messageId, noteTitle(v.note_title?.trim() || content), content, lang, true);
  }
  return { status: "done", content: v.reply.trim(), meta: { ai: true } };
}
