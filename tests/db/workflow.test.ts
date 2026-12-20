import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { asUser, connect, rpc, seed, type Seed } from "./helpers";

// Phase 3 (items 20–25): review queue, provenance, test accounts, week changes, archived customers.
let db: Client;
let s: Seed;
let mgr: string; // a real (non-test) manager of "sales"
let realEmp: string; // a real employee of "sales"

type Saved = { id: string; status: string };
const as = <T>(uid: string, fn: string, args: unknown[]) => asUser(db, uid, () => rpc<T>(db, fn, args));
const read = <T = Record<string, unknown>>(uid: string, sql: string, args: unknown[] = []) =>
  asUser(db, uid, async () => (await db.query(sql, args)).rows as T[]);
async function save(uid: string, content: string) {
  const p = await as<{ message_id: string }>(uid, "post_message", [`w-${randomUUID()}`, `سجل معلومة: ${content}`]);
  return as<Saved>(uid, "save_knowledge_draft", [p.message_id, "x", content, "observation"]);
}
const item = async (id: string) =>
  (await db.query("select status, verification, verified_by, verified_at, used_count from public.knowledge_items where id = $1", [id])).rows[0];
async function realUser(email: string, role: string, dept: string | null) {
  await db.query("insert into public.invitations (workspace_id, email, role, department, display_name) values ($1,$2,$3,$4,$5)",
    [s.wsA, email, role, dept, email.split("@")[0]]);
  return (await db.query("insert into auth.users (email) values ($1) returning id", [email])).rows[0].id as string;
}

beforeAll(async () => {
  db = await connect(); s = await seed(db);
  const sfx = randomUUID().slice(0, 6);
  mgr = await realUser(`mgr-${sfx}@totalcare-eg.com`, "manager", "sales");
  realEmp = await realUser(`rep-${sfx}@totalcare-eg.com`, "employee", "sales");
});
afterAll(async () => db.end());

describe("item 21: who confirmed a note, when, and how often it was used", () => {
  it("records the confirmer and time; confirming again restarts the clock; unconfirming clears it", async () => {
    const n = await save(s.adminA, `مخزن العبور بيقفل الساعة ٥ ${randomUUID().slice(0, 6)}`);
    await as(s.adminA, "review_knowledge", [n.id, "verify"]);
    const first = await item(n.id);
    expect(first).toMatchObject({ verification: "verified", verified_by: s.adminA });
    expect(first.verified_at).toBeInstanceOf(Date);
    await db.query("update public.knowledge_items set verified_at = now() - interval '100 days' where id = $1", [n.id]);
    await as(s.adminA, "review_knowledge", [n.id, "verify"]);
    expect(Date.now() - (await item(n.id)).verified_at.getTime()).toBeLessThan(60_000);
    await as(s.adminA, "review_knowledge", [n.id, "unverify"]);
    expect(await item(n.id)).toMatchObject({ verification: "unverified", verified_by: null, verified_at: null });
  });

  it("counts a use for each published note an answer cites, never for drafts or other workspaces", async () => {
    const pub = await save(s.adminA, `شركة الهدى بتدفع كاش ${randomUUID().slice(0, 6)}`);
    const draft = await save(s.empA, `مسودة ${randomUUID().slice(0, 6)}`);
    expect(await as<number>(s.empA, "note_used", [[pub.id, draft.id]])).toBe(1);
    expect(await as<number>(s.adminB, "note_used", [[pub.id]])).toBe(0);
    expect((await item(pub.id)).used_count).toBe(1);
    expect((await item(draft.id)).used_count).toBe(0);
  });
});

describe("item 20: review queue", () => {
  it("publishes many drafts at once and skips, with a reason, what cannot be published", async () => {
    const a = await save(s.empA, `مستشفى الشروق بيطلب فاتورة ورقي ${randomUUID().slice(0, 6)}`);
    const b = await save(s.empA, `مستشفى الشروق بيستلم الصبح ${randomUUID().slice(0, 6)}`);
    const policy = await asUser(db, s.empA, async () => {
      const p = await rpc<{ message_id: string }>(db, "post_message", [`w-${randomUUID()}`, "سياسة"]);
      return rpc<Saved>(db, "save_knowledge_draft", [p.message_id, "x", `سياسة الخصم ${randomUUID().slice(0, 6)}`, "policy_draft"]);
    });
    await expect(as(s.empA, "review_bulk", [[a.id], "publish"])).resolves.toMatchObject({ done: 0 });
    const r = await as<{ done: number; skipped: { id: string; reason: string }[] }>(s.adminA, "review_bulk",
      [[a.id, b.id, policy.id], "publish"]);
    expect(r.done).toBe(2);
    expect(r.skipped).toEqual([{ id: policy.id, reason: "use_approve_policy" }]);
    expect((await item(a.id)).status).toBe("published");
    expect((await item(policy.id)).status).toBe("draft");
    const arch = await as<{ done: number }>(s.adminA, "review_bulk", [[a.id, b.id], "archive"]);
    expect(arch.done).toBe(2);
  });

  it("spots a draft that says nearly the same as a published note — including a conflicting number", async () => {
    const tag = randomUUID().slice(0, 6);
    const pub = await save(s.adminA, `مستشفى الحياة ${tag} بتدفع بعد ٤٥ يوم من التوريد`);
    const same = await save(s.empA, `مستشفي الحياه ${tag} بتدفع بعد ٦٠ يوم من التوريد`);
    const other = await save(s.empA, `شركة الأدوية بتقفل يوم الجمعة ${randomUUID().slice(0, 6)}`);
    const rows = await read<{ id: string; similar_id: string }>(s.adminA,
      "select id, similar_id from public.knowledge_lookalikes($1)", [[same.id, other.id]]);
    expect(rows).toEqual([{ id: same.id, similar_id: pub.id }]);
  });
});

describe("item 23: reports leave test accounts out", () => {
  it("marks @example.test accounts as test, and real ones not", async () => {
    const rows = (await db.query("select user_id, is_test from public.memberships where user_id = any($1)",
      [[s.adminA, mgr]])).rows;
    expect(Object.fromEntries(rows.map((r) => [r.user_id, r.is_test]))).toEqual({ [s.adminA]: true, [mgr]: false });
  });

  it("«what changed this week»: managers see their department, test accounts never, employees nothing", async () => {
    const tag = randomUUID().slice(0, 6);
    const acc = await as<{ id: string }>(realEmp, "create_account", [`مستشفى الربيع ${tag}`, []]);
    await as(realEmp, "create_opportunity", [null, randomUUID(), acc.id, null, `جهاز رسم قلب ${tag}`]);
    await as(s.empA, "create_account", [`مستشفى اختباري ${tag}`, []]);
    const seen = await read<{ label: string; actor_name: string }>(mgr, "select label, actor_name from public.week_changes()");
    const labels = seen.map((r) => r.label);
    expect(labels).toContain(`مستشفى الربيع ${tag}`);
    expect(labels).toContain(`مستشفى الربيع ${tag} — جهاز رسم قلب ${tag}`);
    expect(labels).not.toContain(`مستشفى اختباري ${tag}`);
    expect(await read(realEmp, "select * from public.week_changes()")).toEqual([]);
  });
});

describe("item 25: archived customers", () => {
  it("an archived customer stops matching; adding it again brings it back", async () => {
    const tag = randomUUID().slice(0, 4);
    const name = `مستشفى الندى ${tag}`;
    const acc = await as<{ id: string }>(s.empA, "create_account", [name, []]);
    await expect(as(s.empA, "set_account_active", [acc.id, false])).rejects.toThrow(/forbidden/);
    await as(s.adminA, "set_account_active", [acc.id, false]);
    expect(await read(s.empA, "select kind, name from public.match_directory($1) where kind = 'account'", [`${name} محتاجة جهاز`])).toEqual([]);
    expect((await read<{ id: string }>(s.empA, "select id from public.find_accounts($1)", [name])).map((r) => r.id)).not.toContain(acc.id);
    const again = await as<{ id: string; duplicate: boolean }>(s.empA, "create_account", [name, []]);
    expect(again).toMatchObject({ id: acc.id, duplicate: true });
    expect(await read(s.empA, "select id from public.match_directory($1)", [`${name} محتاجة جهاز`]))
      .toEqual([{ id: acc.id }]);
  });
  it("an archived product stops matching and the archive is recorded as such", async () => {
    const tag = randomUUID().slice(0, 4);
    const name = `جهاز تعقيم ${tag}`;
    const p = await as<{ id: string }>(s.adminA, "create_product", [name, []]);
    await expect(as(s.empA, "set_product_active", [p.id, false])).rejects.toThrow(/forbidden/);
    await as(s.adminA, "set_product_active", [p.id, false]);
    expect(await read(s.empA, "select id from public.match_directory($1) where kind = 'product'", [`محتاجين ${name}`])).toEqual([]);
    expect(await read(s.adminA, "select action from public.events where entity = 'product' and entity_id = $1 and action = 'archived'", [p.id]))
      .toEqual([{ action: "archived" }]);
    await as(s.adminA, "set_product_active", [p.id, true]);
    expect(await read(s.empA, "select id from public.match_directory($1) where kind = 'product'", [`محتاجين ${name}`])).toEqual([{ id: p.id }]);
  });
});
