import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, connect, rpc, seed, type Seed } from "./helpers";

// Phase 5: assignments, notices, requests, rules and the morning summary.
let db: Client;
let s: Seed;
let mgr: string;
let acc: string;
type Created = { id: string; version: number; status: string; duplicate?: boolean; owner_id?: string | null };

const as = <T>(uid: string, fn: string, args: unknown[]) => asUser(db, uid, () => rpc<T>(db, fn, args));
const read = (uid: string, sql: string, args: unknown[] = []) => asUser(db, uid, async () => (await db.query(sql, args)).rows);
/** System notices in a member's chat, oldest first. */
const notices = async (uid: string) => (await db.query(
  `select m.client_key, m.content, m.meta from public.messages m join public.conversations c on c.id = m.conversation_id
   where c.owner_id = $1 and m.author = 'system' order by m.created_at, m.client_key`, [uid])).rows;
const run = async (at: string) => (await db.query("select private.run_followups($1::timestamptz) as n", [at])).rows[0].n as number;

beforeAll(async () => {
  db = await connect(); s = await seed(db);
  const email = `mgr-a-${randomUUID().slice(0, 6)}@example.test`;
  await db.query("insert into public.invitations (workspace_id, email, role, department, display_name) values ($1,$2,'manager','sales','Manager A')",
    [s.wsA, email]);
  mgr = (await db.query("insert into auth.users (email) values ($1) returning id", [email])).rows[0].id;
  acc = (await as<{ id: string }>(s.empA, "create_account", [`مستشفى المتابعة ${randomUUID().slice(0, 6)}`, []])).id;
});
afterAll(async () => db?.end());

describe("assignments", () => {
  it("tells the assignee once, even when the same task is sent twice", async () => {
    const key = randomUUID();
    const t = await as<Created>(mgr, "create_task", [null, key, "زور مستشفى النيل", s.empA, "2027-03-08"]);
    expect(t.status).toBe("pending_ack");
    const again = await as<Created>(mgr, "create_task", [null, key, "زور مستشفى النيل", s.empA, "2027-03-08"]);
    expect(again).toMatchObject({ id: t.id, duplicate: true });
    const mine = (await notices(s.empA)).filter((n) => n.client_key === `n:assigned:${t.id}`);
    expect(mine).toHaveLength(1);
    expect(mine[0].meta.notice).toMatchObject({ kind: "assigned", by: "Manager A" });
    expect(mine[0].meta.cards[0]).toMatchObject({ type: "task", id: t.id, status: "pending_ack" });
    // The assignee reads it in their own chat; nobody else does.
    const seen = await read(s.empA2, "select id from public.messages where client_key = $1", [`n:assigned:${t.id}`]);
    expect(seen).toHaveLength(0);
  });

  it("tells the giver when the task is accepted, and only then", async () => {
    const t = await as<Created>(mgr, "create_task", [null, randomUUID(), "ابعت عرض السعر", s.empA, null]);
    expect((await notices(mgr)).filter((n) => n.client_key === `n:accepted:${t.id}`)).toHaveLength(0);
    await as(s.empA, "task_action", [t.id, t.version, "acknowledge"]);
    const got = (await notices(mgr)).filter((n) => n.client_key === `n:accepted:${t.id}`);
    expect(got).toHaveLength(1);
    expect(got[0].meta.notice.kind).toBe("accepted");
  });

  it("posts nothing for a task someone gives themself", async () => {
    const before = (await notices(s.empA)).length;
    await as(s.empA, "create_task", [null, randomUUID(), "مهمة لنفسي"]);
    expect((await notices(s.empA)).length).toBe(before);
  });

  it("an employee cannot give a task to someone else", async () => {
    await expect(as(s.empA, "create_task", [null, randomUUID(), "x", s.empA2])).rejects.toThrow(/forbidden/);
  });

  it("taking a task back with Undo removes the assignee's notice", async () => {
    const t = await as<Created>(mgr, "create_task", [null, randomUUID(), "مهمة هتترجع", s.empA, null]);
    expect((await notices(s.empA)).some((n) => n.client_key === `n:assigned:${t.id}`)).toBe(true);
    await as(mgr, "undo_chat_item", ["task", t.id]);
    expect((await notices(s.empA)).some((n) => n.client_key === `n:assigned:${t.id}`)).toBe(false);
  });
});

describe("requests", () => {
  it("a collection promise needs a customer, an amount and a date, and is never a receipt", async () => {
    await expect(as(s.empA, "create_request", [null, randomUUID(), "collection", "وعد تحويل", acc, {}, null, "EGP", "2027-03-07"]))
      .rejects.toThrow(/invalid/);
    await expect(as(s.empA, "create_request", [null, randomUUID(), "collection", "وعد تحويل", acc, {}, 300000, "EGP", null]))
      .rejects.toThrow(/invalid/);
    await expect(as(s.empA, "create_request", [null, randomUUID(), "order", "٥ أجهزة", null, {}, null, null, null]))
      .rejects.toThrow(/account_required/);
    const idea = await as<Created>(s.empA, "create_request", [null, randomUUID(), "idea", "نعمل خصم للمستشفيات الحكومية", null, {}, null, null, null]);
    expect(idea.status).toBe("submitted");
  });

  it("with no route it waits unassigned — no made-up owner", async () => {
    const r = await as<Created>(s.empA, "create_request", [null, randomUUID(), "order", "١٠ أجهزة BiPAP", acc, { items: [{ name: "BiPAP", qty: 10 }] }, null, null, null]);
    expect(r).toMatchObject({ status: "submitted", owner_id: null });
  });

  it("only an admin sets routes; a routed request goes to its owner, who is told once", async () => {
    await expect(as(s.empA, "set_request_route", ["service", s.empA2])).rejects.toThrow(/forbidden/);
    await as(s.adminA, "set_request_route", ["service", s.empA2]);
    const key = randomUUID();
    const r = await as<Created>(s.empA, "create_request", [null, key, "service", "جهاز أكسجين بيصفر", acc, { device: "أكسجين" }, null, null, null]);
    expect(r).toMatchObject({ status: "assigned", owner_id: s.empA2 });
    await as(s.empA, "create_request", [null, key, "service", "جهاز أكسجين بيصفر", acc, {}, null, null, null]);
    const told = (await notices(s.empA2)).filter((n) => n.client_key === `n:req:${r.id}:${s.empA2}`);
    expect(told).toHaveLength(1);
    expect(told[0].meta.cards[0]).toMatchObject({ type: "request", kind: "service", status: "assigned" });
  });

  it("moves through its states by the right people, and tells the creator when it ends", async () => {
    await as(s.adminA, "set_request_route", ["order", s.empA2]);
    const r = await as<Created>(s.empA, "create_request", [null, randomUUID(), "order", "٣ أجهزة", acc, {}, null, null, null]);
    await expect(as(s.empA, "request_action", [r.id, 1, "start"])).rejects.toThrow(/forbidden/);
    await as(s.empA2, "request_action", [r.id, 1, "start"]);
    await expect(as(s.empA2, "request_action", [r.id, 2, "reject"])).rejects.toThrow(/note_required/);
    await as(s.empA2, "request_action", [r.id, 2, "complete", "اتشحن"]);
    await expect(as(s.empA2, "request_action", [r.id, 3, "start"])).rejects.toThrow(/invalid_transition/);
    const done = (await notices(s.empA)).filter((n) => n.client_key === `n:req:${r.id}:completed`);
    expect(done).toHaveLength(1);
    expect(done[0].meta.notice).toMatchObject({ kind: "request_completed", note: "اتشحن" });
    const ev = await read(s.adminA, "select action from public.events where entity = 'request' and entity_id = $1 order by id", [r.id]);
    expect(ev.map((e) => e.action)).toEqual(["created", "start", "complete"]);
  });

  it("an admin assigns an unrouted request; a stale version is refused", async () => {
    await as(s.adminA, "set_request_route", ["order", null]);
    const r = await as<Created>(s.empA, "create_request", [null, randomUUID(), "order", "جهاز واحد", acc, {}, null, null, null]);
    expect(r.owner_id).toBeNull();
    await expect(as(s.empA, "request_action", [r.id, 1, "assign", null, s.empA2])).rejects.toThrow(/forbidden/);
    await as(s.adminA, "request_action", [r.id, 1, "assign", null, s.empA2]);
    await expect(as(s.adminA, "request_action", [r.id, 1, "assign", null, s.empA])).rejects.toThrow(/stale_version/);
  });

  it("others in the company and other companies cannot see a request", async () => {
    const r = await as<Created>(s.empA, "create_request", [null, randomUUID(), "idea", "فكرة سرية", null, {}, null, null, null]);
    expect(await read(s.empA2, "select id from public.requests where id = $1", [r.id])).toHaveLength(0);
    expect(await read(s.adminB, "select id from public.requests where id = $1", [r.id])).toHaveLength(0);
    expect(await read(mgr, "select id from public.requests where id = $1", [r.id])).toHaveLength(1);
    await expect(as(s.adminB, "request_action", [r.id, 1, "reject", "لا"])).rejects.toThrow(/not_found/);
  });
});

describe("rules", () => {
  it("only an admin changes them, within sensible limits", async () => {
    await expect(as(mgr, "set_followup_settings", [8, [0, 1, 2, 3, 4], 2, 14])).rejects.toThrow(/forbidden/);
    await expect(as(s.adminA, "set_followup_settings", [3, [0], null, 14])).rejects.toThrow(/invalid/);
    await expect(as(s.adminA, "set_followup_settings", [8, [], null, 14])).rejects.toThrow(/invalid/);
    await expect(as(s.adminA, "set_followup_settings", [8, [7], null, 14])).rejects.toThrow(/invalid/);
    const v = await as<Record<string, unknown>>(s.adminA, "set_followup_settings", [9, [4, 0, 0, 1], null, 21]);
    expect(v).toEqual({ digest_hour: 9, work_days: [0, 1, 4], escalate_after_days: null, stale_days: 21 });
    expect(await as(s.empA, "followup_settings", [])).toEqual(v);
    await as(s.adminA, "set_followup_settings", [8, [0, 1, 2, 3, 4], null, 14]);
  });
});

describe("morning summary", () => {
  // Sunday 7 March 2027, Cairo (UTC+2): 05:59 UTC = 07:59 local, 06:00 UTC = 08:00 local.
  const DAY = "2027-03-07";
  let late: Created;

  beforeAll(async () => {
    late = await as<Created>(mgr, "create_task", [null, randomUUID(), "مهمة متأخرة", s.empA, "2027-03-01"]);
    await as(s.empA, "task_action", [late.id, late.version, "acknowledge"]);
    await as(s.empA, "create_task", [null, randomUUID(), "مهمة النهارده", null, DAY]);
    await as(s.empA, "create_request", [null, randomUUID(), "collection", "وعد تحويل ٣٠٠ ألف", acc, {}, 300000, "EGP", DAY]);
  });

  it("posts nothing before the summary hour or on a day off", async () => {
    expect(await run("2027-03-07T05:59:00Z")).toBe(0);
    expect(await run("2027-03-05T09:00:00Z")).toBe(0); // Friday
    expect((await notices(s.empA)).some((n) => n.client_key.startsWith("n:digest:"))).toBe(false);
  });

  it("posts one summary per person per day, however often the job runs", async () => {
    expect(await run("2027-03-07T06:00:00Z")).toBeGreaterThan(0);
    expect(await run("2027-03-07T06:15:00Z")).toBe(0);
    expect(await run("2027-03-07T09:00:00Z")).toBe(0);
    const mine = (await notices(s.empA)).filter((n) => n.client_key === `n:digest:${DAY}`);
    expect(mine).toHaveLength(1);
    expect(mine[0].content).toBe("ملخص الصبح");
    expect(mine[0].meta.notice).toMatchObject({ kind: "digest", day: DAY, due_today: 1, overdue: 1, collections_due: 1 });
    const kinds = mine[0].meta.cards.map((c: { type: string }) => c.type);
    expect(kinds).toEqual(["task", "task", "request"]);
    const [job] = (await db.query("select status, attempts from private.job_runs where run_key = $1", [`${s.wsA}:${DAY}`])).rows;
    expect(job).toEqual({ status: "done", attempts: 1 });
  });

  it("says nothing to someone with nothing to do", async () => {
    expect((await notices(s.adminB)).some((n) => n.client_key === `n:digest:${DAY}`)).toBe(false);
  });

  it("tells managers about their team's overdue work only when the admin turned escalation on", async () => {
    const off = (await notices(mgr)).find((n) => n.client_key === `n:digest:${DAY}`);
    expect(off?.meta.notice.team_overdue ?? []).toEqual([]);
    await as(s.adminA, "set_followup_settings", [8, [0, 1, 2, 3, 4], 2, 14]);
    expect(await run("2027-03-08T06:00:00Z")).toBeGreaterThan(0);
    const on = (await notices(mgr)).find((n) => n.client_key === "n:digest:2027-03-08");
    expect(on?.meta.notice.team_overdue).toEqual([{ name: expect.stringMatching(/^emp-a-/), count: 1 }]);
    // An employee in another department is not in this manager's list.
    expect(JSON.stringify(on?.meta.notice.team_overdue)).not.toMatch(/emp-a2/);
    await as(s.adminA, "set_followup_settings", [8, [0, 1, 2, 3, 4], null, 14]);
  });

  it("a failed run is retried, at most three times", async () => {
    const key = `${s.wsB}:2027-03-09`;
    await db.query("insert into private.job_runs (job, run_key, status, attempts, leased_until) values ('digest', $1, 'failed', 1, '2027-03-09T00:00:00Z')", [key]);
    await run("2027-03-09T06:00:00Z");
    expect((await db.query("select status, attempts from private.job_runs where run_key = $1", [key])).rows[0])
      .toEqual({ status: "done", attempts: 2 });
    const key2 = `${s.wsB}:2027-03-10`;
    await db.query("insert into private.job_runs (job, run_key, status, attempts, leased_until) values ('digest', $1, 'failed', 3, '2027-03-10T00:00:00Z')", [key2]);
    await run("2027-03-10T06:00:00Z");
    expect((await db.query("select status, attempts from private.job_runs where run_key = $1", [key2])).rows[0])
      .toEqual({ status: "failed", attempts: 3 });
  });

  it("'show my summary now' posts today's summary once", async () => {
    await as(mgr, "create_task", [null, randomUUID(), "مهمة لمدير", null, "2020-01-01"]);
    const a = await as<{ posted: boolean }>(mgr, "my_digest_now", []);
    const b = await as<{ posted: boolean }>(mgr, "my_digest_now", []);
    expect([a.posted, b.posted]).toEqual([true, false]);
  });
});

describe("undo a request", () => {
  it("takes back a fresh request and its owner's notice; refuses once the owner acted", async () => {
    await as(s.adminA, "set_request_route", ["service", s.empA2]);
    const r = await as<Created>(s.empA, "create_request", [null, randomUUID(), "service", "جهاز بيفصل", acc, {}, null, null, null]);
    expect((await notices(s.empA2)).some((n) => n.client_key === `n:req:${r.id}:${s.empA2}`)).toBe(true);
    await as(s.empA, "undo_request", [r.id]);
    expect(await read(s.empA, "select id from public.requests where id = $1", [r.id])).toHaveLength(0);
    expect((await notices(s.empA2)).some((n) => n.client_key === `n:req:${r.id}:${s.empA2}`)).toBe(false);

    const r2 = await as<Created>(s.empA, "create_request", [null, randomUUID(), "service", "جهاز تاني", acc, {}, null, null, null]);
    await expect(as(s.empA2, "undo_request", [r2.id])).rejects.toThrow(/not_found/);
    await as(s.empA2, "request_action", [r2.id, 1, "start"]);
    await expect(as(s.empA, "undo_request", [r2.id])).rejects.toThrow(/too_late/);
  });
});
