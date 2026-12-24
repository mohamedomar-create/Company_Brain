import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SERVER_SECRET, asUser, connect, rpc, seed, type Seed } from "./helpers";

// Phase 4 chat: "Undo" on what the chat just created.
let db: Client;
let s: Seed;
let acc: string;
type Created = { id: string; version: number; task_id: string | null };

const as = <T>(uid: string, fn: string, args: unknown[]) => asUser(db, uid, () => rpc<T>(db, fn, args));
const read = (uid: string, sql: string, args: unknown[] = []) => asUser(db, uid, async () => (await db.query(sql, args)).rows);
/** A user message and the Brain reply announcing `card`, as the chat stores them. */
async function announce(uid: string, card: Record<string, unknown>) {
  const p = await as<{ message_id: string }>(uid, "post_message", [`u-${randomUUID()}`, "سجل"]);
  const reply = await rpc<{ id: string }>(db, "brain_reply", [SERVER_SECRET, uid, p.message_id, "done", "تمام", { cards: [card] }]);
  return reply.id;
}
const cardOf = async (uid: string, messageId: string) =>
  (await read(uid, "select meta from public.messages where id = $1", [messageId]))[0].meta.cards[0];

beforeAll(async () => {
  db = await connect(); s = await seed(db);
  acc = (await as<{ id: string }>(s.empA, "create_account", [`مستشفى التجربة ${randomUUID().slice(0, 6)}`, []])).id;
});
afterAll(async () => db?.end());

describe("undo_chat_item", () => {
  it("takes back a new task and marks its chat card undone", async () => {
    const t = await as<Created>(s.empA, "create_task", [null, randomUUID(), "اتصل بالعميل"]);
    const m = await announce(s.empA, { type: "task", id: t.id, title: "اتصل بالعميل" });
    await as(s.empA, "undo_chat_item", ["task", t.id]);
    expect(await read(s.empA, "select id from public.tasks where id = $1", [t.id])).toHaveLength(0);
    expect(await cardOf(s.empA, m)).toMatchObject({ id: t.id, undone: true });
    const ev = await read(s.adminA, "select action from public.events where entity = 'task' and entity_id = $1", [t.id]);
    expect(ev.map((e) => e.action)).toContain("undone");
  });

  it("takes back an opportunity together with its follow-up task", async () => {
    const o = await as<Created>(s.empA, "create_opportunity",
      [null, randomUUID(), acc, null, "٥ أجهزة", 5, null, null, "عرض سعر", "2026-12-30"]);
    expect(o.task_id).toBeTruthy();
    await as(s.empA, "undo_chat_item", ["opportunity", o.id]);
    expect(await read(s.empA, "select id from public.opportunities where id = $1", [o.id])).toHaveLength(0);
    expect(await read(s.empA, "select id from public.tasks where id = $1", [o.task_id])).toHaveLength(0);
  });

  it("archives a note instead of deleting it", async () => {
    const p = await as<{ message_id: string }>(s.empA, "post_message", [`w-${randomUUID()}`, "سجل معلومة: x"]);
    const n = await as<{ id: string }>(s.empA, "save_knowledge_draft", [p.message_id, "x", `ملاحظة ${randomUUID().slice(0, 6)}`, "observation"]);
    await as(s.empA, "undo_chat_item", ["knowledge_draft", n.id]);
    const [row] = await read(s.empA, "select status from public.knowledge_items where id = $1", [n.id]);
    expect(row.status).toBe("archived");
  });

  it("refuses once the item was changed, is old, or belongs to someone else", async () => {
    const t = await as<Created>(s.empA, "create_task", [null, randomUUID(), "مهمة اتغيرت"]);
    await as(s.empA, "task_action", [t.id, t.version, "start"]);
    await expect(as(s.empA, "undo_chat_item", ["task", t.id])).rejects.toThrow(/too_late/);

    const old = await as<Created>(s.empA, "create_task", [null, randomUUID(), "مهمة قديمة"]);
    await db.query("update public.tasks set created_at = now() - interval '2 hours' where id = $1", [old.id]);
    await expect(as(s.empA, "undo_chat_item", ["task", old.id])).rejects.toThrow(/too_late/);

    const mine = await as<Created>(s.empA, "create_task", [null, randomUUID(), "مهمة بتاعتي"]);
    await expect(as(s.empA2, "undo_chat_item", ["task", mine.id])).rejects.toThrow(/not_found/);
    await expect(as(s.adminB, "undo_chat_item", ["task", mine.id])).rejects.toThrow(/not_found/);
    await expect(as(s.empA, "undo_chat_item", ["account", acc])).rejects.toThrow(/invalid/);
    expect(await read(s.empA, "select id from public.tasks where id = $1", [mine.id])).toHaveLength(1);
  });
});

describe("undo_review: 5-second undo after publish / archive", () => {
  async function draft(uid: string) {
    const p = await as<{ message_id: string }>(uid, "post_message", [`w-${randomUUID()}`, "سجل معلومة: x"]);
    return as<{ id: string }>(uid, "save_knowledge_draft", [p.message_id, "x", `ملاحظة ${randomUUID().slice(0, 6)}`, "observation"]);
  }
  const state = async (id: string) =>
    (await db.query("select status, visibility from public.knowledge_items where id = $1", [id])).rows[0];

  it("takes back a publish exactly (status and who can see it)", async () => {
    const n = await draft(s.empA);
    const before = await state(n.id);
    await as(s.adminA, "review_knowledge", [n.id, "publish"]);
    expect((await state(n.id)).status).toBe("published");
    expect(await as<number>(s.adminA, "undo_review", [[n.id]])).toBe(1);
    expect(await state(n.id)).toEqual(before);
  });

  it("takes back a bulk archive, but not someone else's action, an old one, or after a later change", async () => {
    const a = await draft(s.empA); const b = await draft(s.empA);
    await as(s.adminA, "review_bulk", [[a.id, b.id], "archive"]);
    expect(await as<number>(s.empA, "undo_review", [[a.id, b.id]])).toBe(0); // not their action
    expect(await as<number>(s.adminA, "undo_review", [[a.id, b.id]])).toBe(2);
    expect((await state(a.id)).status).toBe("draft");
    expect(await as<number>(s.adminA, "undo_review", [[a.id]])).toBe(0); // nothing left to undo

    const c = await draft(s.empA);
    await as(s.adminA, "review_knowledge", [c.id, "publish"]);
    await as(s.adminA, "review_knowledge", [c.id, "verify"]);
    expect(await as<number>(s.adminA, "undo_review", [[c.id]])).toBe(0); // confirmed since

    const d = await draft(s.empA);
    await as(s.adminA, "review_knowledge", [d.id, "publish"]);
    // Events are append-only; age this one as the database owner, with triggers off for one statement.
    await db.query("set session_replication_role = replica");
    await db.query("update public.events set created_at = now() - interval '10 minutes' where entity_id = $1", [d.id]);
    await db.query("set session_replication_role = default");
    expect(await as<number>(s.adminA, "undo_review", [[d.id]])).toBe(0);
  });
});
