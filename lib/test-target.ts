/**
 * Where automated tests and scripts may write. Plain module (no "server-only") so the Playwright
 * config, scripts and the server can all use it.
 *
 * Rule: tests run against staging or a local database only. Production is refused by name, and any
 * other Supabase project is refused too unless it is listed as staging here.
 */
export const PRODUCTION_SUPABASE_REFS = ["eqtdzyjujpyfremoojir"] as const;
export const STAGING_SUPABASE_REFS = ["xcphcrgmcvoddphaorpi"] as const;

function host(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function ref(url: string | undefined): string | null {
  const h = host(url);
  const m = h?.match(/^([a-z0-9]+)\.supabase\.(co|in)$/);
  return m ? m[1] : null;
}

export function isProductionDb(url: string | undefined): boolean {
  const r = ref(url);
  return r !== null && (PRODUCTION_SUPABASE_REFS as readonly string[]).includes(r);
}

export function isAllowedTestDb(url: string | undefined): boolean {
  const h = host(url);
  if (h === "127.0.0.1" || h === "localhost") return true;
  const r = ref(url);
  return r !== null && (STAGING_SUPABASE_REFS as readonly string[]).includes(r);
}

/** Throws unless `url` is the staging (or a local) database. */
export function assertTestTarget(url: string | undefined): void {
  if (isProductionDb(url)) {
    throw new Error(
      "Refusing to run tests against the production database. Point NEXT_PUBLIC_SUPABASE_URL at staging (.env.staging).",
    );
  }
  if (!isAllowedTestDb(url)) {
    throw new Error(
      `Tests only run against the staging database or a local one; got ${host(url) ?? "no database URL"}. Use .env.staging.`,
    );
  }
}
