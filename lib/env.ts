import "server-only";
import { z } from "zod";
import { isProductionDb } from "@/lib/test-target";

/** Server environment, validated once. Never import this file from client components. */
const schema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(20),
  // Proves to the database that a call comes from this server (brain replies, AI ledger).
  BRAIN_SERVER_SECRET: z.string().min(24),

  // AI is optional: without a key the app runs in manual mode.
  AI_API_KEY: z.string().min(1).optional(),
  AI_BASE_URL: z.url().optional(),            // OpenAI-compatible endpoint, e.g. https://.../v1
  AI_PROVIDER: z.string().min(1).default("unset"),
  AI_MODEL: z.string().min(1).optional(),
  AI_PRICE_INPUT_USD_PER_M: z.coerce.number().nonnegative().optional(),
  AI_PRICE_OUTPUT_USD_PER_M: z.coerce.number().nonnegative().optional(),
  AI_PRICE_VERSION: z.string().default("unset"),
  AI_FX_EGP_PER_USD: z.coerce.number().positive().default(54),
  AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(50).max(2000).default(500),
  AI_TIMEOUT_MS: z.coerce.number().int().min(2000).max(60000).default(20000),

  // Test-only password login for synthetic accounts. Never set in production.
  E2E_TEST_LOGIN: z.enum(["true", "false"]).default("false"),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;
export function env(): Env {
  if (!cached) {
    // Treat empty strings (e.g. `AI_API_KEY=`) as unset.
    const raw = Object.fromEntries(Object.entries(process.env).map(([k, v]) => [k, v === "" ? undefined : v]));
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      const fields = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
      throw new Error(`Invalid server environment: ${fields}. See .env.example.`);
    }
    cached = parsed.data;
    // Test login can never be switched on against the production database.
    if (cached.E2E_TEST_LOGIN === "true" && isProductionDb(cached.NEXT_PUBLIC_SUPABASE_URL)) {
      console.error("E2E_TEST_LOGIN ignored: the database is production.");
      cached = { ...cached, E2E_TEST_LOGIN: "false" };
    }
  }
  return cached;
}
