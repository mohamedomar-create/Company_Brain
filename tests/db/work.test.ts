import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, connect, rpc, seed, type Seed } from "./helpers";

let db: Client;
let s: Seed;
let mgrSales: string;   // manager of "sales" (same department as empA)
let nile: string;       // account in workspace A
let bipap: string;      // product in workspace A
let otherAcc: string;   // account in workspace B

type Created = { id: string; version: number; task_id: string | null; duplicate: boolean };
type TaskRes = { id: string; version: number; status: string; duplicate: boolean };

const msg = async (uid: string, text: string) =>
  (await asUser(db, uid, () => rpc<{ message_id: string }>(db, "post_message", [`w-${randomUUID()}`, text]))).message_id;
const as = <T>(uid: string, fn: string, args: unknown[]) => asUser(db, uid, () => rpc<T>(db, fn, args));
const read = (uid: string, sql: string, args: unknown[] = []) =>
  asUser(db, uid, async () => (await db.query(sql, args)).rows);

beforeAll(async () => {
  db = await connect();
  s = await seed(db);
  const suffix = Math.random().toString(36).slice(2, 8);
  await db.query(
    "insert into public.invitations (workspace_id, email, role, department, display_name) values ($1,$2,'manager','sales','mgr')",
    [s.wsA, `mgr-${suffix}@example.test`]);
  mgrSales = (await db.query("insert into auth.users (email) values ($1) returning id", [`mgr-${suffix}@example.test`])).rows[0].id;
  nile = (await as<{ id: string }>(s.empA, "create_account", ["مستشفى النيل", ["النيل التخصصي", "Nile Hospital"]])).id;
  bipap = (await as<{ id: string }>(s.adminA, "create_product", ["BiPAP", ["بايباب"]])).id;
  otherAcc = (await as<{ id: string }>(s.adminB, "create_account", ["مستشفى بعيد", []])).id;
});
afterAll(async () => db?.end());

describe("directory", () => {
  it("returns the existing account for the same normalized name", async () => {
    const again = await as<{ id: string; duplicate: boolean }>(s.empA2, "create_account", ["مستشفي  النيل", []]);
    expect(again).toMatchObject({ id: nile, duplicate: true });
  });

  it("finds directory entries inside a sentence, longest alias first", async () => {
    const rows = await read(s.empA, "select kind, id, name from public.match_directory($1)",
      ["النيل التخصصي محتاجة ١٠ أجهزة بايباب"]);
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "account", id: nile }),
      expect.objectContaining({ kind: "product", id: bipap }),
    ]));
  });

  it("never matches another workspace's directory", async () => {
    expect(await read(s.empA, "select * from public.match_directory($1)", ["مستشفى بعيد"])).toEqual([]);
    expect(await read(s.empA, "select * from public.find_accounts($1)", ["بعيد"])).toEqual([]);
  });

  it("lets only admins edit directory entries", async () => {
    await expect(as(s.empA, "update_account", [nile, "x", []])).rejects.toThrow(/forbidden/);
    await as(s.adminA, "update_account", [nile, "مستشفى النيل", ["النيل التخصصي", "Nile Hospital", "النيل"]]);
    const [row] = await read(s.empA, "select aliases from public.accounts where id = $1", [nile]);
    expect(row.aliases).toContain("النيل");
  });
});

describe("spelling variants and merging (item 8)", () => {
  it("treats ى/ي, أ/ا and ة/ه as the same letter when matching customers", async () => {
    const amal = (await as<{ id: string }>(s.empA, "create_account", ["مستشفى الأمل", []])).id;
    for (const variant of ["مستشفي الامل", "مستشفى الأمل", "مستشفى الامل"]) {
      const rows = await read(s.empA, "select id from public.match_directory($1)", [`${variant} محتاجة جهاز`]);
      expect(rows).toEqual([expect.objectContaining({ id: amal })]);
    }
    expect(await as(s.empA2, "create_account", ["مستشفي الامل", []])).toMatchObject({ id: amal, duplicate: true });
  });

  it("lists possible duplicates and lets an admin merge them without losing an opportunity", async () => {
    const keep = (await as<{ id: string }>(s.empA, "create_account", ["مستشفى الشفاء", []])).id;
    const drop = (await as<{ id: string }>(s.empA, "create_account", ["الشفاء", ["Shifa"]])).id;
    const opp = await as<Created>(s.empA, "create_opportunity",
      [null, randomUUID(), drop, null, "جهاز أكسجين", 1, null, null, null, null]);
    const dups = await read(s.adminA, "select kind, keep_id, drop_id from public.directory_duplicates()");
    expect(dups).toContainEqual({ kind: "account", keep_id: keep, drop_id: drop });

    await expect(as(s.empA, "merge_directory", ["account", keep, drop])).rejects.toThrow(/forbidden/);
    const merged = await as<{ moved: number; aliases: string[] }>(s.adminA, "merge_directory", ["account", keep, drop]);
    expect(merged.moved).toBe(1);
    expect(merged.aliases).toEqual(expect.arrayContaining(["الشفاء", "Shifa"]));
    const [o] = await read(s.empA, "select account_id from public.opportunities where id = $1", [opp.id]);
    expect(o.account_id).toBe(keep);
    expect(await read(s.empA, "select id from public.accounts where id = $1", [drop])).toHaveLength(0);
    // The old spelling still finds the customer in chat.
    expect(await read(s.empA, "select id from public.match_directory($1)", ["الشفاء محتاجة جهاز"]))
      .toEqual([expect.objectContaining({ id: keep })]);
    expect(await read(s.adminA, "select * from public.directory_duplicates() where drop_id = $1", [drop])).toHaveLength(0);
  });
});

describe("opportunity + follow-up from one message", () => {
  it("creates exactly one opportunity and one task, even when replayed 3 times", async () => {
    const m = await msg(s.empA, "مستشفى النيل محتاجة ١٠ أجهزة BiPAP وعرض سعر الخميس");
    const call = () => as<Created>(s.empA, "create_opportunity",
      [m, "0", nile, bipap, "١٠ أجهزة BiPAP", 10, null, null, "عرض سعر", "2026-12-24"]);
    const results = [await call(), await call(), await call()];
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(results.map((r) => r.duplicate)).toEqual([false, true, true]);
    const opps = await read(s.empA, "select * from public.opportunities where source_message_id = $1", [m]);
    const tasks = await read(s.empA, "select * from public.tasks where source_message_id = $1", [m]);
    expect(opps).toHaveLength(1);
    expect(tasks).toHaveLength(1);
    expect(opps[0]).toMatchObject({ quantity: 10, value: null, currency: null, stage: "identified", next_action: "عرض سعر" });
    expect(tasks[0]).toMatchObject({ title: "عرض سعر", status: "open", opportunity_id: opps[0].id });
    expect(tasks[0].due_on.toISOString().slice(0, 10)).toBe("2026-12-24");
  });

  it("rejects a value without currency, zero quantity, and unknown accounts", async () => {
    await expect(as(s.empA, "create_opportunity", [null, randomUUID(), nile, null, "x", null, 1000, null]))
      .rejects.toThrow(/invalid/);
    await expect(as(s.empA, "create_opportunity", [null, randomUUID(), nile, null, "x", 0]))
      .rejects.toThrow(/invalid/);
    await expect(as(s.empA, "create_opportunity", [null, randomUUID(), otherAcc, null, "x"]))
      .rejects.toThrow(/not_found/);
  });

  it("refuses a source message that is not the caller's", async () => {
    const m = await msg(s.empA2, "رسالة زميل");
    await expect(as(s.empA, "create_opportunity", [m, "0", nile, null, "x"])).rejects.toThrow(/not_found/);
  });
});

describe("visibility", () => {
  let opp: Created;
  beforeAll(async () => {
    opp = await as<Created>(s.empA, "create_opportunity", [null, randomUUID(), nile, null, "فرصة للرؤية", 2]);
  });

  it("owner, same-department manager and admin see it; others don't", async () => {
    const q = "select id from public.opportunities where id = $1";
    expect(await read(s.empA, q, [opp.id])).toHaveLength(1);
    expect(await read(mgrSales, q, [opp.id])).toHaveLength(1);
    expect(await read(s.adminA, q, [opp.id])).toHaveLength(1);
    expect(await read(s.empA2, q, [opp.id])).toHaveLength(0);
    expect(await read(s.adminB, q, [opp.id])).toHaveLength(0);
    expect(await read(null as unknown as string, q, [opp.id]).catch(() => [])).toHaveLength(0);
  });

  it("a colleague cannot update it, even with the right version", async () => {
    await expect(as(s.empA2, "update_opportunity", [opp.id, 1, { quantity: 3 }])).rejects.toThrow(/not_found/);
    await expect(as(s.adminB, "update_opportunity", [opp.id, 1, { quantity: 3 }])).rejects.toThrow(/not_found/);
  });

  it("direct table writes are impossible", async () => {
    await expect(asUser(db, s.empA, () =>
      db.query("update public.opportunities set value = 1, currency = 'EGP' where id = $1", [opp.id])))
      .rejects.toThrow(/permission denied/);
    await expect(asUser(db, s.empA, () =>
      db.query("insert into public.tasks (workspace_id, title, assignee_id, creator_id, idem_key) values ($1,'x',$2,$2,'x')",
        [s.wsA, s.empA]))).rejects.toThrow(/permission denied/);
  });
});

describe("corrections and stage changes", () => {
  let opp: Created;
  beforeAll(async () => {
    opp = await as<Created>(s.empA, "create_opportunity", [null, randomUUID(), nile, bipap, "١٠ أجهزة", 10]);
  });

  it("corrects quantity with history, then rejects the stale version", async () => {
    const m = await msg(s.empA, "مش ١٠ أجهزة، هما ٦");
    const r = await as<{ version: number; changed: boolean }>(s.empA, "update_opportunity", [opp.id, 1, { quantity: 6 }, m]);
    expect(r).toMatchObject({ version: 2, changed: true });
    const [ev] = await read(s.adminA,
      "select data, source_message_id from public.events where entity_id = $1 and action = 'updated'", [opp.id]);
    expect(ev.data).toEqual({ before: { quantity: 10 }, after: { quantity: 6 } });
    expect(ev.source_message_id).toBe(m);
    await expect(as(s.empA, "update_opportunity", [opp.id, 1, { quantity: 7 }])).rejects.toThrow(/stale_version/);
  });

  it("keeps unknown value as null and requires currency with a value", async () => {
    await expect(as(s.empA, "update_opportunity", [opp.id, 2, { value: 50000 }])).rejects.toThrow(/invalid/);
    const r = await as<{ version: number }>(s.empA, "update_opportunity", [opp.id, 2, { value: 50000, currency: "EGP" }]);
    expect(r.version).toBe(3);
  });

  it("enforces stage rules: next action, reason to go back, outcome to close, closed is final", async () => {
    await expect(as(s.empA, "set_opportunity_stage", [opp.id, 3, "qualified"])).rejects.toThrow(/next_action_required/);
    await as(s.empA, "update_opportunity", [opp.id, 3, { next_action: "زيارة", next_action_date: "2026-12-28" }]);
    await as(s.empA, "set_opportunity_stage", [opp.id, 4, "quotation"]);
    await expect(as(s.empA, "set_opportunity_stage", [opp.id, 5, "qualified"])).rejects.toThrow(/reason_required/);
    await as(s.empA, "set_opportunity_stage", [opp.id, 5, "qualified", "العميل طلب مراجعة"]);
    await expect(as(s.empA, "set_opportunity_stage", [opp.id, 6, "won"])).rejects.toThrow(/outcome_required/);
    await as(s.empA, "set_opportunity_stage", [opp.id, 6, "won", null, "اتفاق مبدئي"]);
    await expect(as(s.empA, "update_opportunity", [opp.id, 7, { quantity: 1 }])).rejects.toThrow(/not_editable/);
    await expect(as(s.empA, "set_opportunity_stage", [opp.id, 7, "lost", null, "x"])).rejects.toThrow(/not_editable/);
  });
});

describe("tasks", () => {
  it("a self task is open; replay returns the same task", async () => {
    const m = await msg(s.empA, "فكرني أكلم الدكتور بكرة");
    const a = await as<TaskRes>(s.empA, "create_task", [m, "0", "أكلم الدكتور", null, "2026-12-18"]);
    const b = await as<TaskRes>(s.empA, "create_task", [m, "0", "أكلم الدكتور", null, "2026-12-18"]);
    expect(a).toMatchObject({ status: "open", duplicate: false });
    expect(b).toMatchObject({ id: a.id, duplicate: true });
  });

  it("employees cannot assign to others; same-department managers can (pending acknowledgment)", async () => {
    await expect(as(s.empA, "create_task", [null, randomUUID(), "x", s.empA2])).rejects.toThrow(/forbidden/);
    await expect(as(mgrSales, "create_task", [null, randomUUID(), "x", s.empA2])).rejects.toThrow(/forbidden/);
    await expect(as(mgrSales, "create_task", [null, randomUUID(), "x", s.adminB])).rejects.toThrow(/not_found/);
    const t = await as<TaskRes>(mgrSales, "create_task", [null, randomUUID(), "زيارة مستشفى النيل", s.empA, "2026-12-20"]);
    expect(t.status).toBe("pending_ack");
    expect(await read(s.empA2, "select id from public.tasks where id = $1", [t.id])).toHaveLength(0);
  });

  it("follows the status rules", async () => {
    const t = await as<TaskRes>(s.adminA, "create_task", [null, randomUUID(), "تقرير", s.empA]);
    await expect(as(s.adminA, "task_action", [t.id, 1, "acknowledge"])).rejects.toThrow(/forbidden/);
    await expect(as(s.empA, "task_action", [t.id, 1, "complete"])).rejects.toThrow(/invalid_transition/);
    await as(s.empA, "task_action", [t.id, 1, "acknowledge"]);
    await expect(as(s.empA, "task_action", [t.id, 1, "start"])).rejects.toThrow(/stale_version/);
    await as(s.empA, "task_action", [t.id, 2, "start"]);
    await expect(as(s.empA, "task_action", [t.id, 3, "cancel"])).rejects.toThrow(/forbidden/);
    const done = await as<{ status: string }>(s.empA, "task_action", [t.id, 3, "complete", "خلصت"]);
    expect(done.status).toBe("done");
    await expect(as(s.adminA, "task_action", [t.id, 4, "cancel"])).rejects.toThrow(/invalid_transition/);
  });

  it("a completed task can be undone by its assignee, back to where it was (item 13)", async () => {
    const t = await as<TaskRes>(s.empA, "create_task", [null, randomUUID(), "أبعت العرض", null, "2026-12-20"]);
    await as(s.empA, "task_action", [t.id, 1, "start"]);
    await as(s.empA, "task_action", [t.id, 2, "complete", "اتبعت"]);
    await expect(as(s.adminA, "task_action", [t.id, 3, "reopen"])).rejects.toThrow(/forbidden/);
    const back = await as<{ status: string; version: number }>(s.empA, "task_action", [t.id, 3, "reopen"]);
    expect(back).toMatchObject({ status: "in_progress", version: 4 });
    const [row] = await read(s.empA, "select status, done_at, completion_note from public.tasks where id = $1", [t.id]);
    expect(row).toMatchObject({ status: "in_progress", done_at: null, completion_note: null });
    await expect(as(s.empA, "task_action", [t.id, 4, "reopen"])).rejects.toThrow(/invalid_transition/);
  });
});

describe("pending clarifications", () => {
  it("can be claimed once by its owner, and a new one replaces the old", async () => {
    const m = await msg(s.empA, "فرصة: مستشفى غير معروف");
    const p1 = await as<{ id: string }>(s.empA, "create_pending", ["clarification", { step: "account" }, m, 60]);
    const p2 = await as<{ id: string }>(s.empA, "create_pending", ["clarification", { step: "account2" }, m, 60]);
    await expect(as(s.empA, "claim_pending", [p1.id])).rejects.toThrow(/expired/);
    await expect(as(s.empA2, "claim_pending", [p2.id])).rejects.toThrow(/expired/);
    const c = await as<{ payload: { step: string } }>(s.empA, "claim_pending", [p2.id]);
    expect(c.payload.step).toBe("account2");
    await expect(as(s.empA, "claim_pending", [p2.id])).rejects.toThrow(/expired/);
    expect(await read(s.empA2, "select id from public.pending_actions where id = $1", [p2.id])).toHaveLength(0);
  });
});

describe("pipeline totals", () => {
  it("sums per currency and counts unknown values separately", async () => {
    // A fresh workspace B fixture keeps the numbers exact.
    const acc = otherAcc;
    const mk = (value: number | null, currency: string | null) =>
      as(s.adminB, "create_opportunity", [null, randomUUID(), acc, null, "x", null, value, currency]);
    await mk(100000, "EGP");
    await mk(250000.5, "EGP");
    await mk(2000, "USD");
    await mk(null, null);
    await mk(null, null);
    const rows = await read(s.adminB, "select * from public.pipeline_summary()");
    expect(rows).toEqual([
      { stage: "identified", currency: "EGP", opportunities: 2, with_value: 2, total_value: "350000.50" },
      { stage: "identified", currency: "USD", opportunities: 1, with_value: 1, total_value: "2000.00" },
      { stage: "identified", currency: null, opportunities: 2, with_value: 0, total_value: null },
    ]);
    // Workspace A never sees B's pipeline.
    const a = await read(s.adminA, "select * from public.pipeline_summary()");
    expect(a.some((r) => r.total_value === "350000.50")).toBe(false);
  });
});
