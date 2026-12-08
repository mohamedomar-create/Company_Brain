import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, connect, rpc, seed, SERVER_SECRET, type Seed } from "./helpers";

let db: Client;
let s: Seed;

beforeAll(async () => {
  db = await connect();
  s = await seed(db);
});
afterAll(async () => db?.end());

type PostResult = { message_id: string; duplicate: boolean; process: boolean; status?: string; reply?: { content: string } | null };
const post = (uid: string, key: string, text: string) =>
  asUser(db, uid, () => rpc<PostResult>(db, "post_message", [key, text]));

describe("invitations and membership", () => {
  it("creates membership and a private conversation when an invited user signs up", async () => {
    const { rows } = await db.query(
      "select m.role, (select count(*) from public.conversations c where c.owner_id = m.user_id)::int as convs from public.memberships m where user_id = $1",
      [s.empA]);
    expect(rows).toEqual([{ role: "employee", convs: 1 }]);
  });

  it("rejects sign-up of an email that was not invited", async () => {
    await expect(db.query("insert into auth.users (email) values ('stranger@example.test')"))
      .rejects.toThrow(/not_invited/);
  });

  it("lets only admins invite", async () => {
    await expect(asUser(db, s.empA, () => rpc(db, "invite_member", ["x1@example.test", "X", "employee", null])))
      .rejects.toThrow(/forbidden/);
    const out = await asUser(db, s.adminA, () =>
      rpc<{ status: string }>(db, "invite_member", ["New.Person@Example.test", "New", "employee", "sales"]));
    expect(out.status).toBe("invited");
    const { rows } = await db.query("select email from public.invitations where email = 'new.person@example.test'");
    expect(rows).toHaveLength(1);
  });

  it("cannot be bypassed by writing tables directly", async () => {
    await expect(asUser(db, s.empA, () =>
      db.query("insert into public.memberships (workspace_id, user_id, role, display_name) values ($1,$2,'admin','x')",
        [s.wsA, s.empA]))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, s.empA, () =>
      db.query("update public.memberships set role = 'admin' where user_id = $1", [s.empA])))
      .rejects.toThrow(/permission denied/);
  });
});

describe("tenant isolation", () => {
  it("shows each user only their own workspace", async () => {
    const a = await asUser(db, s.empA, async () => (await db.query("select id from public.workspaces")).rows);
    expect(a).toEqual([{ id: s.wsA }]);
    const b = await asUser(db, s.adminB, async () => (await db.query("select id from public.memberships")).rows);
    expect(b).toHaveLength(1);
  });

  it("never returns another user's or workspace's messages", async () => {
    await post(s.empA, `k-${randomUUID()}`, "رسالة خاصة من A");
    await post(s.adminB, `k-${randomUUID()}`, "رسالة خاصة من B");
    const seenByEmpA2 = await asUser(db, s.empA2, async () =>
      (await db.query("select content from public.messages")).rows);
    expect(seenByEmpA2).toEqual([]);
    const seenByAdminB = await asUser(db, s.adminB, async () =>
      (await db.query("select content from public.messages")).rows.map((r) => r.content));
    expect(seenByAdminB).toEqual(["رسالة خاصة من B"]);
  });

  it("hides admin-only data from employees", async () => {
    const rows = await asUser(db, s.empA, async () => ({
      events: (await db.query("select 1 from public.events")).rowCount,
      inv: (await db.query("select 1 from public.invitations")).rowCount,
      usage: (await db.query("select 1 from public.ai_usage")).rowCount,
    }));
    expect(rows).toEqual({ events: 0, inv: 0, usage: 0 });
  });

  it("gives anonymous requests nothing", async () => {
    await expect(asUser(db, null, async () => {
      await db.query("set local role anon");
      return db.query("select * from public.messages");
    })).rejects.toThrow(/permission denied/);
  });
});

describe("messages", () => {
  it("saves a message exactly once per client key", async () => {
    const key = `k-${randomUUID()}`;
    const first = await post(s.empA, key, "سجل معلومة: الاختبار");
    const second = await post(s.empA, key, "سجل معلومة: الاختبار");
    const third = await post(s.empA, key, "سجل معلومة: الاختبار");
    expect(first).toMatchObject({ duplicate: false, process: true });
    expect(second).toMatchObject({ duplicate: true, process: false, message_id: first.message_id });
    expect(third.message_id).toBe(first.message_id);
    const { rows } = await db.query("select count(*)::int as n from public.messages where client_key = $1", [key]);
    expect(rows[0].n).toBe(1);
  });

  it("stores one Brain reply per message, replays it on retry, and lets failed messages be retried", async () => {
    const key = `k-${randomUUID()}`;
    const p = await post(s.empA, key, "hello");
    await rpc(db, "brain_reply", [SERVER_SECRET, s.empA, p.message_id, "failed", "حصلت مشكلة", {}]);
    const retry = await post(s.empA, key, "hello");
    expect(retry).toMatchObject({ duplicate: true, process: true });
    await rpc(db, "brain_reply", [SERVER_SECRET, s.empA, p.message_id, "done", "تمام", {}]);
    const replay = await post(s.empA, key, "hello");
    expect(replay).toMatchObject({ process: false, status: "done" });
    expect(replay.reply?.content).toBe("تمام");
    const { rows } = await db.query("select count(*)::int as n from public.messages where reply_to = $1", [p.message_id]);
    expect(rows[0].n).toBe(1);
  });

  it("refuses Brain replies without the server secret or for another user's message", async () => {
    const p = await post(s.empA, `k-${randomUUID()}`, "hi");
    await expect(asUser(db, s.empA, () =>
      rpc(db, "brain_reply", ["wrong", s.empA, p.message_id, "done", "fake", {}]))).rejects.toThrow(/forbidden/);
    await expect(rpc(db, "brain_reply", [SERVER_SECRET, s.empA2, p.message_id, "done", "x", {}]))
      .rejects.toThrow(/not_found/);
  });

  it("blocks deactivated members completely", async () => {
    const victim = s.empA2;
    await asUser(db, s.adminA, () => rpc(db, "set_member_active", [victim, false]));
    await expect(post(victim, `k-${randomUUID()}`, "hi")).rejects.toThrow(/not_member/);
    const seen = await asUser(db, victim, async () => (await db.query("select 1 from public.workspaces")).rowCount);
    expect(seen).toBe(0);
    await asUser(db, s.adminA, () => rpc(db, "set_member_active", [victim, true]));
  });
});

describe("knowledge drafts", () => {
  it("creates one private draft per source message, with an audit event", async () => {
    const p = await post(s.empA, `k-${randomUUID()}`, "سجل معلومة: مستشفى النيل بتفضل التوريد يوم الأحد");
    const a = await asUser(db, s.empA, () =>
      rpc<{ id: string; duplicate: boolean }>(db, "save_knowledge_draft", [p.message_id, "مستشفى النيل", "بتفضل التوريد يوم الأحد", "observation"]));
    const b = await asUser(db, s.empA, () =>
      rpc<{ id: string; duplicate: boolean }>(db, "save_knowledge_draft", [p.message_id, "مستشفى النيل", "بتفضل التوريد يوم الأحد", "observation"]));
    expect(b).toMatchObject({ id: a.id, duplicate: true });
    const ev = await db.query("select count(*)::int as n from public.events where entity_id = $1 and action = 'draft_created'", [a.id]);
    expect(ev.rows[0].n).toBe(1);
    const others = await asUser(db, s.empA2, async () => (await db.query("select 1 from public.knowledge_items where id = $1", [a.id])).rowCount);
    expect(others).toBe(0);
  });

  it("refuses notes from someone else's message", async () => {
    const p = await post(s.empA, `k-${randomUUID()}`, "note");
    await expect(asUser(db, s.empA2, () => rpc(db, "save_knowledge_draft", [p.message_id, "t", "c", "observation"])))
      .rejects.toThrow(/not_found/);
  });
});

describe("audit events", () => {
  it("are append-only", async () => {
    await expect(db.query("update public.events set action = 'x'")).rejects.toThrow(/append-only/);
    await expect(db.query("delete from public.events")).rejects.toThrow(/append-only/);
  });
});

describe("AI budget ledger", () => {
  const reserve = (ws: string, cost: number, req = randomUUID()) =>
    rpc<{ ok: boolean; reason?: string; level?: string }>(db, "ai_reserve",
      [SERVER_SECRET, ws, null, req, "test", "test-provider", "test-model", cost, 54, "v1"]);

  it("reserves, settles to actual cost and blocks above the monthly cap", async () => {
    const req = randomUUID();
    expect(await reserve(s.wsB, 4, req)).toMatchObject({ ok: true });
    await rpc(db, "ai_settle", [SERVER_SECRET, req, "settled", 1200, 300, 1.5, null]);
    await rpc(db, "ai_settle", [SERVER_SECRET, req, "settled", 1200, 300, 1.5, null]); // idempotent
    const b = (await db.query("select reserved_egp::float, spent_egp::float from public.ai_budget where workspace_id = $1", [s.wsB])).rows[0];
    expect(b).toEqual({ reserved_egp: 0, spent_egp: 1.5 });
    expect(await reserve(s.wsB, 9)).toMatchObject({ ok: false, reason: "budget_exhausted" }); // cap 10
  });

  it("never over-reserves under concurrent requests", async () => {
    const clients = await Promise.all(Array.from({ length: 8 }, () => connect()));
    try {
      const results = await Promise.all(clients.map((c) =>
        rpc<{ ok: boolean }>(c, "ai_reserve", [SERVER_SECRET, s.wsA, null, randomUUID(), "t", "p", "m", 3, 54, "v1"])));
      expect(results.filter((r) => r.ok)).toHaveLength(3); // 3 × 3 = 9 ≤ 10
    } finally {
      await Promise.all(clients.map((c) => c.end()));
    }
  });

  it("refuses ledger calls without the server secret", async () => {
    await expect(asUser(db, s.adminA, () =>
      rpc(db, "ai_reserve", ["nope", s.wsA, null, randomUUID(), "t", "p", "m", 0, 54, "v1"]))).rejects.toThrow(/forbidden/);
  });
});
