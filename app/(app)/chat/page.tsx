import { cookies } from "next/headers";
import { LANG_COOKIE, parseLang, t } from "@/lib/i18n";
import { currentMember, supabaseServer } from "@/lib/supabase/server";
import { Chat, type ChatMessage } from "@/components/chat";
import { aiMissingSettings } from "@/lib/ai/failures";
import { cairoToday } from "@/lib/domain/dates";

export default async function ChatPage() {
  const lang = parseLang((await cookies()).get(LANG_COOKIE)?.value);
  const sb = await supabaseServer();
  // RLS limits this to the signed-in user's own conversation. Bounded: the last 30 messages (fast first paint on phones).
  const { data } = await sb
    .from("messages")
    .select("id, author, content, status, meta, client_key, reply_to, created_at")
    .order("created_at", { ascending: false })
    .limit(30);
  const initial = ((data ?? []) as ChatMessage[]).reverse();
  // Phase 5: a task card in a notice shows the task as it is now (accepted elsewhere → no «قبلت» button).
  const waiting = initial.flatMap((m) => (m.author === "system" ? m.meta?.cards ?? [] : []))
    .filter((c) => c.type === "task" && c.status === "pending_ack" && c.id).map((c) => c.id!);
  if (waiting.length) {
    const { data: now } = await sb.from("tasks").select("id, status").in("id", waiting);
    const status = new Map((now ?? []).map((x) => [x.id as string, x.status as string]));
    for (const m of initial) for (const c of m.meta?.cards ?? []) {
      if (c.type === "task" && c.id && waiting.includes(c.id)) c.status = status.get(c.id) ?? "cancelled";
    }
  }
  // Everyone is told when the smart assistant is not set up, with what still works (no technical reason).
  // Admins already get the full banner (with the reason and a link to Settings) from the layout: one banner, not two.
  const member = await currentMember();
  const aiDown = aiMissingSettings().length > 0 && member?.role !== "admin";
  return <Chat initial={initial} d={t(lang)} aiDown={aiDown} today={cairoToday()} />;
}
