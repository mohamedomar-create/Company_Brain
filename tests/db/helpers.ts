import { Client } from "pg";

export const SERVER_SECRET = "test-server-secret-0123456789";

export async function connect() {
  const url = process.env.TEST_DATABASE_URL ?? "postgresql://postgres@127.0.0.1:54329/cb_test";
  const c = new Client({ connectionString: url });
  await c.connect();
  return c;
}

/** Run queries as an authenticated Supabase user (RLS applies). Rolls back nothing: each call commits. */
export async function asUser<T>(db: Client, userId: string | null, fn: () => Promise<T>): Promise<T> {
  await db.query("begin");
  try {
    await db.query("set local role authenticated");
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [userId ?? ""]);
    const out = await fn();
    await db.query("commit");
    return out;
  } catch (e) {
    await db.query("rollback");
    throw e;
  }
}

export type Seed = {
  wsA: string; wsB: string;
  adminA: string; empA: string; empA2: string; adminB: string;
};

/** Two synthetic workspaces. Users are created through invitations, like production. */
export async function seed(db: Client): Promise<Seed> {
  await db.query(
    "insert into private.server_secret (secret_sha256) values (encode(extensions.digest($1,'sha256'),'hex')) on conflict (id) do update set secret_sha256 = excluded.secret_sha256",
    [SERVER_SECRET],
  );
  const ws = async (name: string) =>
    (await db.query("insert into public.workspaces (name, settings) values ($1, $2) returning id",
      [name, { ai_monthly_cap_egp: 10 }])).rows[0].id as string;
  const wsA = await ws("Demo A");
  const wsB = await ws("Demo B");
  const user = async (w: string, email: string, role: string, dept: string | null = null) => {
    await db.query(
      "insert into public.invitations (workspace_id, email, role, department, display_name) values ($1,$2,$3,$4,$5)",
      [w, email, role, dept, email.split("@")[0]]);
    return (await db.query("insert into auth.users (email) values ($1) returning id", [email])).rows[0].id as string;
  };
  const suffix = Math.random().toString(36).slice(2, 8);
  return {
    wsA, wsB,
    adminA: await user(wsA, `admin-a-${suffix}@example.test`, "admin"),
    empA: await user(wsA, `emp-a-${suffix}@example.test`, "employee", "sales"),
    empA2: await user(wsA, `emp-a2-${suffix}@example.test`, "employee", "service"),
    adminB: await user(wsB, `admin-b-${suffix}@example.test`, "admin"),
  };
}

export async function rpc<T = unknown>(db: Client, fn: string, args: unknown[]): Promise<T> {
  const placeholders = args.map((_, i) => `$${i + 1}`).join(", ");
  const { rows } = await db.query(`select public.${fn}(${placeholders}) as r`, args);
  return rows[0].r as T;
}
