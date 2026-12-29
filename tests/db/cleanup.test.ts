import { readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { asUser, connect, rpc, seed, type Seed } from "./helpers";

const SCRIPT = readFileSync(join(__dirname, "../../scripts/cleanup-test-data.sql"), "utf8");
const APPLY_LINE = "select set_config('cleanup.apply', 'false', true);";

let db: Client;
let s: Seed;
let realUser: string;
let realNote: string;
let markedNote: string;
let realReq: string;
let testReq: string;

async function note(uid: string, content: string) {
  const p = await asUser(db, uid, () => rpc<{ message_id: string }>(db, "post_message", [`c-${randomUUID()}`, `سجل معلومة: ${content}`]));
  return (await asUser(db, uid, () => rpc<{ id: string }>(db, "save_knowledge_draft", [p.message_id, content.slice(0, 40), content, "observation"]))).id;
}

/** Runs the script inside a transaction that is always rolled back, and returns what `check` saw. */
async function run<T>(apply: boolean, check: () => Promise<T>): Promise<{ report: { what: string; rows: string }[]; seen: T }> {
  expect(SCRIPT).toContain(APPLY_LINE);
  const sql = apply ? SCRIPT.replace(APPLY_LINE, "select set_config('cleanup.apply', 'true', true);") : SCRIPT;
  await db.query("begin");
  try {
    const results = await db.query(sql) as unknown as { rows: { what: string; rows: string }[] }[];
    const report = results[results.length - 1].rows;
    return { report, seen: await check() };
  } finally {
    await db.query("rollback");
  }
}

const count = async (q: string, args: unknown[] = []) => Number((await db.query(q, args)).rows[0].n);

beforeAll(async () => {
  db = await connect();
  s = await seed(db);
  const email = `real-${randomUUID().slice(0, 8)}@totalcare-eg.com`;
  await db.query("insert into public.invitations (workspace_id, email, role, display_name) values ($1,$2,'admin','Real Admin')", [s.wsA, email]);
  realUser = (await db.query("insert into auth.users (email) values ($1) returning id", [email])).rows[0].id;
  realNote = await note(realUser, "مستشفى الأمل بتدفع بعد ٤٥ يوم من التوريد");
  markedNote = await note(realUser, `ملاحظة تجربة (اختبار ${Date.now()})`);
  await note(s.empA, "مسودة من حساب اختبار");
  await note(s.adminB, "ملاحظة في شركة الاختبار");
  // Phase 5: a real person's request handled by a test account, and a test account's own request.
  const acc = (await asUser(db, realUser, () => rpc<{ id: string }>(db, "create_account", [`عميل حقيقي ${randomUUID().slice(0, 6)}`, []]))).id;
  await asUser(db, realUser, () => rpc(db, "set_request_route", ["order", s.empA2]));
  realReq = (await asUser(db, realUser, () => rpc<{ id: string }>(db, "create_request", [null, randomUUID(), "order", "٥ أجهزة", acc, {}, null, null, null]))).id;
  testReq = (await asUser(db, s.empA, () => rpc<{ id: string }>(db, "create_request", [null, randomUUID(), "order", "طلب اختبار", acc, {}, null, null, null]))).id;
});
afterAll(async () => db.end());

describe("cleanup-test-data.sql", () => {
  it("dry run reports what it would remove and changes nothing", async () => {
    const before = await count("select count(*) n from auth.users where email like '%@example.test'");
    const { report, seen } = await run(false, () => count("select count(*) n from auth.users where email like '%@example.test'"));
    expect(seen).toBe(before);
    const rows = Object.fromEntries(report.map((r) => [r.what, Number(r.rows)]));
    expect(rows["test accounts (@example.test)"]).toBeGreaterThanOrEqual(4);
    expect(rows["notes (all versions)"]).toBeGreaterThanOrEqual(3);
    expect(rows["workspaces with only test members"]).toBeGreaterThanOrEqual(1);
  });

  it("apply leaves no test data and keeps real data", async () => {
    const { seen } = await run(true, async () => ({
      users: await count("select count(*) n from auth.users where email like '%@example.test'"),
      members: await count("select count(*) n from public.memberships m join auth.users u on u.id = m.user_id where u.email like '%@example.test'"),
      invites: await count("select count(*) n from public.invitations where email like '%@example.test'"),
      wsB: await count("select count(*) n from public.workspaces where id = $1", [s.wsB]),
      testEvents: await count("select count(*) n from public.events where actor_id = any($1::uuid[])", [[s.adminA, s.empA, s.empA2, s.adminB]]),
      marked: await count("select count(*) n from public.knowledge_items where id = $1", [markedNote]),
      real: await count("select count(*) n from public.knowledge_items where id = $1", [realNote]),
      realUser: await count("select count(*) n from public.memberships where user_id = $1 and active", [realUser]),
      wsA: await count("select count(*) n from public.workspaces where id = $1", [s.wsA]),
      testReq: await count("select count(*) n from public.requests where id = $1", [testReq]),
      realReqWaiting: await count("select count(*) n from public.requests where id = $1 and owner_id is null and status = 'submitted'", [realReq]),
      routes: await count("select count(*) n from public.request_routes where workspace_id = $1", [s.wsA]),
    }));
    expect(seen).toEqual({ users: 0, members: 0, invites: 0, wsB: 0, testEvents: 0, marked: 0, real: 1, realUser: 1, wsA: 1,
      testReq: 0, realReqWaiting: 1, routes: 0 });
  });
});
