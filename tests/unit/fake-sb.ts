import { vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

type Rows = Record<string, unknown>[];
export type Call = { fn: string; args: Record<string, unknown> };
export type Query = { table: string; ops: [string, unknown[]][] };

/**
 * A small stand-in for the Supabase client: RPCs answer from handlers, table reads answer from
 * `tables[name]` (filters are recorded, not applied — each test sets the rows the query should return).
 */
export function fakeSb(
  rpcs: Record<string, (args: Record<string, unknown>) => unknown> = {},
  tables: Record<string, Rows | ((q: Query) => Rows)> = {},
) {
  const calls: Call[] = [];
  const queries: Query[] = [];
  const sb = {
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      const h = rpcs[fn];
      if (!h) return { data: null, error: { message: `unexpected rpc ${fn}` } };
      try { return { data: h(args), error: null }; } catch (e) { return { data: null, error: { message: (e as Error).message } }; }
    }),
    from: vi.fn((table: string) => {
      const q: Query = { table, ops: [] };
      queries.push(q);
      const rows = () => { const t = tables[table]; return typeof t === "function" ? t(q) : (t ?? []); };
      const builder: Record<string, unknown> = {};
      for (const op of ["select", "eq", "in", "not", "gt", "gte", "lt", "order", "limit", "is", "or"]) {
        builder[op] = (...a: unknown[]) => { q.ops.push([op, a]); return builder; };
      }
      builder.maybeSingle = async () => ({ data: rows()[0] ?? null, error: null });
      builder.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
        Promise.resolve({ data: rows(), error: null }).then(res, rej);
      return builder;
    }),
  } as unknown as SupabaseClient;
  return { sb, calls, queries };
}
