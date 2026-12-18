/** Is the assistant working, and if not, why? Pure: the caller loads the rows. */
export type FailureRow = { reason: string; created_at: string };
export type Health = {
  down: boolean;
  reason: string | null;           // the reason to show (most recent relevant one)
  missing: string[];               // missing server settings (names only)
  total7d: number;
  byReason: Record<string, number>;
  lastFailureAt: string | null;
};

const HOUR = 3600_000;

export function assistantHealth(input: { missing: string[]; failures: FailureRow[]; lastSuccessAt: string | null; now?: Date }): Health {
  const now = (input.now ?? new Date()).getTime();
  const week = input.failures.filter((f) => now - Date.parse(f.created_at) <= 7 * 24 * HOUR);
  const byReason: Record<string, number> = {};
  for (const f of week) byReason[f.reason] = (byReason[f.reason] ?? 0) + 1;
  const latest = [...week].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const since = input.lastSuccessAt ? Date.parse(input.lastSuccessAt) : 0;
  const afterSuccess = latest.filter((f) => Date.parse(f.created_at) > since);
  const lastHour = afterSuccess.filter((f) => now - Date.parse(f.created_at) <= HOUR);

  let down = false;
  let reason: string | null = latest[0]?.reason ?? null;
  if (input.missing.length) { down = true; reason = "not_configured"; }
  else if (afterSuccess[0]?.reason === "budget") { down = true; reason = "budget"; }
  else if (lastHour.length >= 3) { down = true; reason = lastHour[0].reason; }

  return { down, reason, missing: input.missing, total7d: week.length, byReason, lastFailureAt: latest[0]?.created_at ?? null };
}
