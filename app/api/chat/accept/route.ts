import { NextResponse } from "next/server";
import { z } from "zod";
import { currentMember, supabaseServer } from "@/lib/supabase/server";
import { missingConfig } from "@/lib/setup-check";

const body = z.object({ id: z.uuid() });

/** POST /api/chat/accept — the assignee accepts a task someone sent them (task_action 'acknowledge'). */
export async function POST(req: Request) {
  if (missingConfig().length > 0) return NextResponse.json({ error: "not_configured" }, { status: 503 });
  const member = await currentMember();
  if (!member) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const p = body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const sb = await supabaseServer();
  // RLS: only a task the member can see. The database checks the member is its assignee.
  const { data: task } = await sb.from("tasks").select("id, version, status").eq("id", p.data.id).maybeSingle();
  if (!task) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (task.status !== "pending_ack") return NextResponse.json({ ok: true, already: true });
  const { error } = await sb.rpc("task_action", {
    p_id: task.id, p_version: task.version, p_action: "acknowledge", p_note: null, p_due_on: null,
  });
  if (error) {
    const code = /forbidden/.test(error.message) ? "forbidden" : /stale_version/.test(error.message) ? "stale_version" : "failed";
    return NextResponse.json({ error: code }, { status: code === "failed" ? 503 : 409 });
  }
  return NextResponse.json({ ok: true });
}
