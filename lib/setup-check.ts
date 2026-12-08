/**
 * Names (never values) of required settings that are missing or invalid.
 * Used to show a clear setup page instead of crashing with "Internal Server Error".
 * Safe for proxy.ts, server components and tests: reads process.env only.
 */
export function missingConfig(env: Record<string, string | undefined> = process.env): string[] {
  const missing: string[] = [];
  if (!/^https:\/\/\S+$/.test(env.NEXT_PUBLIC_SUPABASE_URL ?? "") && !/^http:\/\/(127\.0\.0\.1|localhost)/.test(env.NEXT_PUBLIC_SUPABASE_URL ?? ""))
    missing.push("NEXT_PUBLIC_SUPABASE_URL");
  if ((env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "").length < 20) missing.push("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
  if ((env.BRAIN_SERVER_SECRET ?? "").length < 24) missing.push("BRAIN_SERVER_SECRET");
  return missing;
}
