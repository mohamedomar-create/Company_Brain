import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { handleMessage } from "@/lib/brain";
import { chatRequestSchema } from "@/lib/domain/chat";
import { env } from "@/lib/env";
import { LANG_COOKIE, parseLang } from "@/lib/i18n";
import { currentMember, supabaseServer } from "@/lib/supabase/server";
import { missingConfig } from "@/lib/setup-check";

export const maxDuration = 60;

type PostResult = {
  message_id: string; duplicate: boolean; process: boolean;
  status?: string; reply?: Record<string, unknown> | null;
};

/**
 * POST /api/chat — save the message once (idempotent by clientKey), process it, return the Brain reply.
 * Workspace, user and role come only from the session, never from the request body.
 */
export async function POST(req: Request) {
  if (missingConfig().length > 0) return NextResponse.json({ error: "not_configured" }, { status: 503 });
  const member = await currentMember();
  if (!member) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const body = chatRequestSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "invalid_request" }, { status: 400 });

  const sb = await supabaseServer();
  const { data: saved, error } = await sb.rpc("post_message", {
    p_client_key: body.data.clientKey, p_content: body.data.text,
  });
  if (error || !saved) return NextResponse.json({ error: "save_failed" }, { status: 503 });
  const p = saved as PostResult;

  if (!p.process) {
    // Duplicate retry: return the original outcome, never process twice.
    return NextResponse.json({ messageId: p.message_id, duplicate: true, status: p.status, reply: p.reply ?? null },
      { status: p.status === "processing" ? 202 : 200 });
  }

  const uiLang = parseLang((await cookies()).get(LANG_COOKIE)?.value ?? member.locale);
  let out;
  try {
    out = await handleMessage(sb, { workspaceId: member.workspaceId, userId: member.userId, uiLang },
      p.message_id, body.data.text, body.data.choice);
  } catch {
    out = {
      status: "failed" as const,
      content: uiLang === "en" ? "Something went wrong. Please retry." : "حصلت مشكلة. اضغط إعادة المحاولة.",
      meta: { retry: true },
    };
  }

  const { data: reply, error: rErr } = await sb.rpc("brain_reply", {
    p_server_secret: env().BRAIN_SERVER_SECRET, p_actor_id: member.userId, p_message_id: p.message_id,
    p_status: out.status, p_content: out.content, p_meta: out.meta,
  });
  if (rErr) return NextResponse.json({ messageId: p.message_id, error: "reply_failed" }, { status: 503 });
  return NextResponse.json({ messageId: p.message_id, duplicate: p.duplicate, status: out.status, reply });
}
