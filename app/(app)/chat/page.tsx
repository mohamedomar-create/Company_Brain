import { cookies } from "next/headers";
import { LANG_COOKIE, parseLang, t } from "@/lib/i18n";
import { supabaseServer } from "@/lib/supabase/server";
import { Chat, type ChatMessage } from "@/components/chat";

export default async function ChatPage() {
  const lang = parseLang((await cookies()).get(LANG_COOKIE)?.value);
  const sb = await supabaseServer();
  // RLS limits this to the signed-in user's own conversation. Bounded: last 50 messages.
  const { data } = await sb
    .from("messages")
    .select("id, author, content, status, meta, client_key, reply_to, created_at")
    .order("created_at", { ascending: false })
    .limit(50);
  const initial = ((data ?? []) as ChatMessage[]).reverse();
  return <Chat initial={initial} d={t(lang)} />;
}
