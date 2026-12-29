import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { answer } from "@/lib/ai/answer";
import { aiConfig } from "@/lib/ai/config";
import { recordAiFailure } from "@/lib/ai/failures";
import { interpret } from "@/lib/ai/interpret";
import { isQuestion, noteTitle, parseCommand } from "@/lib/domain/chat";
import { t, type Lang } from "@/lib/i18n";
import { bestHits, factLine, factMeta, sourceCard } from "@/lib/knowledge/answer";
import { localDigits } from "@/lib/format";
import { cairoToday } from "@/lib/domain/dates";
import { searchKnowledge } from "@/lib/knowledge/search";
import type { KnowledgeHit, SourceCard } from "@/lib/knowledge/types";
import { parseWorkCommand } from "@/lib/domain/work";
import {
  acceptTask, answerFor, assignTask, correctNumber, draftOpportunity, draftRequest, draftTask, finishOpportunity, finishRequest,
  finishTask, listWork, offerRecord, openPending,
  resume, type Hooks, type WorkCard,
} from "@/lib/work/engine";
import { groundedMoney, groundedQuantity, mentioned } from "@/lib/work/ground";

export type ReplyCard =
  | { type: "knowledge_draft"; id: string; title: string; status?: "draft" | "published"; kind?: string; created?: true }
  | SourceCard
  | { type: "ai_unavailable"; reason: string }
  | WorkCard;
export type BrainOutput = { status: "done" | "failed"; content: string; meta: { cards?: ReplyCard[]; retry?: boolean; ai?: boolean } };
type Ctx = { workspaceId: string; userId: string; uiLang: Lang };

const T = {
  ar: {
    saved: (title: string) => `تمام، حفظت المعلومة دي كمسودة: «${title}».`,
    published: (title: string) => `تمام، سجلت المعلومة ونشرتها للشركة: «${title}».`,
    policy: (title: string) => `سجلت السياسة كمسودة: «${title}». مش هتتطبق غير لما الأدمن يعتمدها.`,
    dup: (title: string) => `المعلومة دي متسجلة قبل كده: «${title}».`,
    help: [
      "أقدر أساعدك في:",
      "• «سجل معلومة: …» أحفظ معلومة، أو اسأل سؤال / «ابحث: …» وأدور في المسجل.",
      "• «فرصة: مستشفى النيل محتاجة ١٠ أجهزة BiPAP، وهتابع معاهم يوم الخميس» أسجل فرصة ومهمة متابعة.",
      "• «مهمة: أكلم المورد بكرة» أو «فكرني أبعت العرض يوم الأحد» أسجل مهمة.",
      "• «مش ٤٥ يوم، هي ٣٠» أصحح الرقم في آخر معلومة أو فرصة اتكلمنا عنها.",
      "• «مهامي»، «فرصي المفتوحة»، «مين عنده مهام متأخرة؟».",
    ].join("\n"),
    expired: "السؤال ده انتهى أو اتجاوب قبل كده. ابعت طلبك تاني.",
    off: "المساعد الذكي مش متاح دلوقتي. تقدر تكتب «سجل معلومة: …» أو «ابحث: …».",
    budget: "وصلنا لحد ميزانية الذكاء الاصطناعي الشهر ده. الحفظ والبحث اليدوي («سجل معلومة: …» و«ابحث: …») لسه شغالين.",
    error: "ماقدرتش أفهم الرسالة دلوقتي. جرب تاني، أو اكتب «سجل معلومة: …».",
    saveFailed: "ماقدرتش أحفظ المعلومة. جرب تاني.",
    searchFailed: "ماقدرتش أدور دلوقتي. جرب تاني.",
    none: "مفيش معلومة مسجلة عن ده لحد دلوقتي. لو تعرفها، اكتب «سجل معلومة: …».",
    found: "لقيت أكتر من معلومة مسجلة عن ده:",
  },
  en: {
    saved: (title: string) => `Done — saved as a draft note: “${title}”.`,
    published: (title: string) => `Done — saved and published to the company: “${title}”.`,
    policy: (title: string) => `Saved as a policy draft: “${title}”. It is not in force until an admin approves it.`,
    dup: (title: string) => `That note was already saved: “${title}”.`,
    help: [
      "I can help with:",
      "• “note: …” saves a note; ask a question or “search: …” to look through what's recorded.",
      "• “opportunity: Nile Hospital needs 10 BiPAP units, follow up Thursday” records an opportunity and a follow-up task.",
      "• “task: call the supplier tomorrow” or “remind me to send the quote on Sunday” records a task.",
      "• “not 45 days, it's 30” corrects the number in the last note or opportunity we talked about.",
      "• “my tasks”, “my open opportunities”, “overdue tasks”.",
    ].join("\n"),
    expired: "That question has expired or was already answered. Send your request again.",
    off: "The AI assistant is unavailable right now. Write “note: …” or “search: …”.",
    budget: "This month's AI budget is used up. Manual saving and searching (“note: …”, “search: …”) still work.",
    error: "I couldn't process that right now. Try again, or write “note: …”.",
    saveFailed: "I couldn't save the note. Please try again.",
    searchFailed: "I couldn't search right now. Please try again.",
    none: "Nothing is recorded about that yet. If you know it, write “note: …”.",
    found: "More than one note is recorded about that:",
  },
};

/**
 * Replies are always in the member's chosen language. A Latin word in an Arabic conversation ("dpc", a model
 * number) never switches it to English.
 */
function replyLang(_text: string, uiLang: Lang): Lang {
  return uiLang;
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
  // The publishing rule, word for word as Settings shows it (one rule, one wording).
  const rule = t(lang).pubRule;
  const line = data.duplicate ? null : data.kind === "policy_draft" ? rule[2] : data.status === "published" ? rule[0] : rule[1];
  return {
    status: "done",
    content: line ? `${msg(data.title)}\n${line}` : msg(data.title),
    meta: { ai, cards: [{ type: "knowledge_draft", id: data.id, title: data.title, status: data.status, kind: data.kind, created: true }] },
  };
}

/**
 * Deterministic answer (item 7): the best match as one line — the fact, when it was recorded, how sure —
 * then its source card. Several equally good matches are listed one line each, never a weaker one.
 */
function listSources(all: KnowledgeHit[], lang: Lang, ai = false): BrainOutput {
  const hits = bestHits(all);
  const today = cairoToday();
  const lines = hits.length === 1
    ? [factLine(hits[0], lang, today)]
    : [T[lang].found, ...hits.map((h) => `• ${factLine(h, lang, today)}`)];
  return { status: "done", content: lines.join("\n"), meta: { ai, cards: hits.map(sourceCard) } };
}

const abstain = (lang: Lang, ai = false): BrainOutput => ({ status: "done", content: T[lang].none, meta: { ai } });

/** Answer from permitted sources only: AI synthesis when available, otherwise the best source as one line. */
async function answerFrom(sb: SupabaseClient, ctx: Ctx, question: string, all: KnowledgeHit[], lang: Lang): Promise<BrainOutput> {
  const hits = bestHits(all);
  const r = await answer(sb, ctx, question, hits); // records the reason itself when it cannot answer
  if (!r.ok) return listSources(hits, lang); // budget/error: still show the evidence, never a guess
  if (!r.value.found) return abstain(lang, true);
  const cited = r.value.cited;
  // One line first: the answer, then when it was recorded and how sure (from the one note it rests on).
  const content = cited.length === 1 ? `${r.value.text} — ${factMeta(cited[0], lang, cairoToday())}` : r.value.text;
  return { status: "done", content: localDigits(content, lang), meta: { ai: true, cards: cited.map(sourceCard) } };
}

/** Every reply in the member's language uses that language's digits (item 9): no "١٧ ديسمبر" next to "45". */
export async function handleMessage(
  sb: SupabaseClient, ctx: Ctx, messageId: string, text: string, choice?: { pendingId: string; value: string },
): Promise<BrainOutput> {
  const out = await reply(sb, ctx, messageId, text, choice);
  // Item 21: every note an answer rests on counts one use (shown on the note's page).
  const used = (out.meta.cards ?? []).filter((c) => c.type === "knowledge_source").map((c) => (c as { id: string }).id);
  if (used.length) {
    const { error } = await sb.rpc("note_used", { p_ids: used.slice(0, 10) });
    if (error) console.error("note_used failed", error.message);
  }
  return { ...out, content: localDigits(out.content, ctx.uiLang) };
}

async function reply(
  sb: SupabaseClient, ctx: Ctx, messageId: string, text: string, choice?: { pendingId: string; value: string },
): Promise<BrainOutput> {
  const lang = replyLang(text, ctx.uiLang);
  const s = T[lang];
  const hooks: Hooks<BrainOutput> = { note: (msgId, body, l) => saveNote(sb, msgId, noteTitle(body), body, "observation", l, false) };

  // 0. A tapped clarification button: only an offered option of the user's own open question counts.
  if (choice) {
    const p = await openPending(sb);
    const value = p && p.id === choice.pendingId ? answerFor(p.payload, "", choice.value) : null;
    const out = value ? await resume(sb, ctx, p!.id, value, hooks) : null;
    return out ?? { status: "done", content: T[ctx.uiLang].expired, meta: {} };
  }

  // 1. Deterministic commands: no model, no cost.
  const cmd = parseCommand(text);
  if (cmd?.type === "note") return saveNote(sb, messageId, noteTitle(cmd.content), cmd.content, "observation", lang, false);
  if (cmd?.type === "policy") return saveNote(sb, messageId, noteTitle(cmd.content), cmd.content, "policy_draft", lang, false);
  if (cmd?.type === "help") return { status: "done", content: s.help, meta: {} };
  if (cmd?.type === "search") {
    const hits = await searchKnowledge(sb, cmd.query);
    if (!hits) return { status: "failed", content: s.searchFailed, meta: { retry: true } };
    return hits.length ? listSources(hits, lang) : abstain(lang);
  }
  const work = parseWorkCommand(text);
  if (work?.type === "list") return listWork(sb, ctx, work.list, lang);
  if (work?.type === "correct") return correctNumber(sb, ctx, messageId, work.from, work.to, lang);
  if (work?.type === "task" && work.assignee) return assignTask(sb, ctx, messageId, work.body, work.assignee, lang);
  if (work?.type === "task") return finishTask(sb, draftTask(messageId, "task", work.body), lang);
  if (work?.type === "accept") return acceptTask(sb, ctx, messageId, lang);
  if (work?.type === "request") {
    const d = await draftRequest(sb, messageId, "req", work.kind, work.body);
    return d ? finishRequest(sb, d, lang) : { status: "failed", content: s.saveFailed, meta: { retry: true } };
  }
  if (work?.type === "opportunity") {
    const d = await draftOpportunity(sb, messageId, "opp", work.body);
    return d ? finishOpportunity(sb, ctx, d, lang) : { status: "failed", content: s.saveFailed, meta: { retry: true } };
  }

  // 1b. A typed answer to the user's open clarification (a number, a date, a customer name).
  if (text.length <= 120) {
    const p = await openPending(sb);
    const value = p ? answerFor(p.payload, text) : null;
    const out = value ? await resume(sb, ctx, p!.id, value, hooks) : null;
    if (out) return out;
  }

  // 2. Questions: keyword search first (free). With hits, answer only from them.
  const question = isQuestion(text);
  if (question) {
    const hits = await searchKnowledge(sb, text);
    if (!hits) return { status: "failed", content: s.searchFailed, meta: { retry: true } };
    if (hits.length) return answerFrom(sb, ctx, text, hits, lang);
    if (!aiConfig()) {
      await recordAiFailure(sb, ctx, "chat.interpret", "not_configured");
      return abstain(lang);
    }
  }

  // 3. One economical model call, behind the budget guard.
  const r = await interpret(sb, ctx, text);
  if (!r.ok) {
    if (question) return abstain(lang); // already searched: nothing recorded
    // Without the AI, a short message like "dpc" or "مستشفى النيل" is most likely a lookup: show matches if any.
    const hits = text.length <= 200 ? await searchKnowledge(sb, text) : null;
    if (hits?.length) return listSources(hits, lang);
    if (hits && text.trim().split(/\s+/).length <= 3) return abstain(lang); // a lookup word, not a statement
    // Looks like work (customer, quantity, price, date)? Ask what to record instead of guessing.
    const offer = await offerRecord(sb, messageId, text, lang);
    if (offer) return offer;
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
    return saveNote(sb, messageId, noteTitle(content), content, "observation", lang, true);
  }
  if (v.intent === "knowledge.question") {
    const query = v.search_query?.trim() || text;
    const hits = query === text && question ? [] : await searchKnowledge(sb, query);
    if (!hits) return { status: "failed", content: s.searchFailed, meta: { retry: true, ai: true } };
    return hits.length ? answerFrom(sb, ctx, text, hits, lang) : abstain(lang, true);
  }
  if ((v.intent === "opportunity.create" || v.intent === "task.create") && v.work) {
    const w = v.work;
    const when = mentioned(w.when, text) ? w.when : null;
    let out: BrainOutput | null = null;
    if (v.intent === "task.create") {
      const title = w.description?.trim() || text;
      out = await finishTask(sb, draftTask(messageId, "ai:task", title, when ?? text), lang);
    } else {
      const d = await draftOpportunity(sb, messageId, "ai:opp", w.description?.trim() || text, {
        context: text,
        accountHint: mentioned(w.account, text) ? w.account : null,
        productHint: mentioned(w.product, text) ? w.product : null,
        quantity: groundedQuantity(text, w.quantity),
        money: groundedMoney(text, w.value, w.currency),
        followUp: w.follow_up?.trim() || null,
        dateText: when ?? text,
      });
      out = d ? await finishOpportunity(sb, ctx, d, lang) : null;
    }
    if (!out) return { status: "failed", content: s.saveFailed, meta: { retry: true, ai: true } };
    return { ...out, meta: { ...out.meta, ai: true } };
  }
  return { status: "done", content: v.reply.trim(), meta: { ai: true } };
}
