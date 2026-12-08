import { NextResponse } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { supabaseServer } from "@/lib/supabase/server";

/**
 * Test-only password login for synthetic accounts (Playwright). Disabled unless E2E_TEST_LOGIN=true.
 * Real users have no password (they log in with an email code), so this grants nothing extra.
 */
export async function POST(req: Request) {
  if (env().E2E_TEST_LOGIN !== "true") return new NextResponse(null, { status: 404 });
  const body = z.object({ email: z.email(), password: z.string().min(8) }).safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  const sb = await supabaseServer();
  const { error } = await sb.auth.signInWithPassword(body.data);
  if (error) return NextResponse.json({ error: "login_failed" }, { status: 401 });
  return NextResponse.json({ ok: true });
}
