import "server-only";
import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";
import { AiError, structuredCall } from "./adapter";
import { aiConfig } from "./config";
import { costEgp, maxReservationEgp } from "./cost";
import { recordAiFailure, type AiFailure } from "./failures";

export type AiResult<T> = { ok: true; value: T } | { ok: false; reason: "off" | "budget" | "error" };

/**
 * One structured model call behind the workspace budget: reserve the maximum cost first,
 * call, then settle with actual usage. No call is made without a successful reservation.
 */
export async function budgetedCall<T>(
  sb: SupabaseClient,
  ctx: { workspaceId: string; userId: string },
  args: { purpose: string; system: string; user: string; schemaName: string; schema: object; output: z.ZodType<T> },
): Promise<AiResult<T>> {
  // Every way of not getting an answer is recorded with its real reason (Settings shows them).
  const fail = async <R extends "off" | "budget" | "error">(reason: R, code: AiFailure) => {
    await recordAiFailure(sb, ctx, args.purpose, code);
    return { ok: false as const, reason };
  };
  const cfg = aiConfig();
  if (!cfg) return fail("off", "not_configured");
  const secret = env().BRAIN_SERVER_SECRET;
  const requestId = randomUUID();
  const reserve = maxReservationEgp(cfg, args.system.length + args.user.length + JSON.stringify(args.schema).length, cfg.maxOutputTokens);

  const { data: r, error: rErr } = await sb.rpc("ai_reserve", {
    p_server_secret: secret, p_workspace_id: ctx.workspaceId, p_user_id: ctx.userId,
    p_request_id: requestId, p_purpose: args.purpose, p_provider: cfg.provider, p_model: cfg.model,
    p_max_cost_egp: reserve, p_fx_rate: cfg.fxEgpPerUsd, p_price_version: cfg.priceVersion,
  });
  if (rErr) return fail("error", "reserve_failed");
  if (!r?.ok) return fail("budget", "budget");

  const settle = (status: "settled" | "failed", inTok: number | null, outTok: number | null, cost: number, code?: string) =>
    sb.rpc("ai_settle", {
      p_server_secret: secret, p_request_id: requestId, p_status: status,
      p_input_tokens: inTok, p_output_tokens: outTok, p_cost_egp: cost, p_error_code: code ?? null,
    });

  try {
    const { json, usage } = await structuredCall(cfg, args);
    // Use actual usage when reported; otherwise keep the conservative reservation as the cost.
    const cost = usage.inputTokens !== null && usage.outputTokens !== null
      ? costEgp(cfg, usage.inputTokens, usage.outputTokens) : reserve;
    const parsed = args.output.safeParse(json);
    await settle("settled", usage.inputTokens, usage.outputTokens, cost, parsed.success ? undefined : "invalid_output");
    return parsed.success ? { ok: true, value: parsed.data } : fail("error", "invalid_output");
  } catch (e) {
    const err = e instanceof AiError ? e : new AiError("network", String(e), true);
    await settle("failed", null, null, err.maybeBilled ? reserve : 0, err.code);
    const status = err.message.match(/provider status (\d{3})/)?.[1];
    return fail("error", status ? `http_${Number(status)}` : (err.code as AiFailure));
  }
}
