import { NextResponse } from "next/server";
import { z } from "zod";
import { currentMember, supabaseServer } from "@/lib/supabase/server";
import { missingConfig } from "@/lib/setup-check";

const body = z.object({ type: z.enum(["task", "opportunity", "knowledge_draft", "request"]), id: z.uuid() });

/** POST /api/chat/undo — take back an item the chat just created (see undo_chat_item). */
export async function POST(req: Request) {
  if (missingConfig().length > 0) return NextResponse.json({ error: "not_configured" }, { status: 503 });
  if (!(await currentMember())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const p = body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const sb = await supabaseServer();
  const { error } = p.data.type === "request"
    ? await sb.rpc("undo_request", { p_id: p.data.id })
    : await sb.rpc("undo_chat_item", { p_type: p.data.type, p_id: p.data.id });
  if (error) {
    const code = /too_late/.test(error.message) ? "too_late" : /not_found/.test(error.message) ? "not_found" : "failed";
    return NextResponse.json({ error: code }, { status: code === "failed" ? 503 : 409 });
  }
  return NextResponse.json({ ok: true });
}
