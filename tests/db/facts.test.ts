import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { noteTitle } from "../../lib/domain/chat";
import { SERVER_SECRET, asUser, connect, rpc, seed, type Seed } from "./helpers";

type Saved = { id: string; title: string; status: string; kind: string };
let db: Client;
let s: Seed;

async function save(uid: string, title: string, content: string, kind = "observation") {
  const p = await asUser(db, uid, () => rpc<{ message_id: string }>(db, "post_message", [`f-${randomUUID()}`, `سجل معلومة: ${content}`]));
  return asUser(db, uid, () => rpc<Saved>(db, "save_knowledge_draft", [p.message_id, title, content, kind]));
}
const correct = (uid: string, id: string, title: string, content: string) =>
  asUser(db, uid, () => rpc<{ id: string; title: string; changed: boolean; status?: string }>(db, "correct_knowledge", [id, title, content]));
const review = (uid: string, id: string, action: string) =>
  asUser(db, uid, () => rpc<{ status: string; kind: string }>(db, "review_knowledge", [id, action]));
const row = async (id: string) => (await db.query("select title, content, status, kind from public.knowledge_items where id = $1", [id])).rows[0];

beforeAll(async () => { db = await connect(); s = await seed(db); });
afterAll(async () => db.end());

describe("one fact per note: the text is the fact", () => {
  it("the title is always made from the text, never from a separate field", async () => {
    const n = await save(s.adminA, "مستشفى الأمل بتدفع بعد ٤٥ يوم", "مستشفى الأمل بتدفع بعد ٣٠ يوم من التوريد");
    expect(n.title).toBe("مستشفى الأمل بتدفع بعد ٣٠ يوم من التوريد");
  });

  it("a title-only correction is impossible", async () => {
    const n = await save(s.adminA, "x", "شركة النور بتستلم يوم الأحد");
    const r = await correct(s.adminA, n.id, "شركة النور بتستلم يوم الاتنين", "شركة النور بتستلم يوم الأحد");
    expect(r.changed).toBe(false);
    expect((await row(n.id)).title).toBe("شركة النور بتستلم يوم الأحد");
    expect((await row(n.id)).status).toBe("published");
  });

  it("a text correction makes a new version whose title follows the new text", async () => {
    const n = await save(s.adminA, "x", "مستشفى السلام بتدفع بعد ٤٥ يوم");
    const r = await correct(s.adminA, n.id, "ignored", "مستشفى السلام بتدفع بعد ٣٠ يوم");
    expect(r.changed).toBe(true);
    expect(r.title).toBe("مستشفى السلام بتدفع بعد ٣٠ يوم");
    expect((await row(n.id)).status).toBe("superseded");
  });

  it("the database title rule matches the app's", async () => {
    const samples = [
      "قصير",
      "  سطر أول\nسطر تاني",
      "مستشفى النيل التخصصي بتفضل التوريد يوم الأحد الصبح بدري قبل الساعة تسعة عشان المخازن",
      "a".repeat(75),
    ];
    for (const t of samples) {
      const { rows } = await db.query("select private.note_title($1) as t", [t]);
      expect(rows[0].t).toBe(noteTitle(t.trim()));
    }
  });
});

describe("publishing rule", () => {
  it("admin notes publish at once; employee notes and every policy start as drafts", async () => {
    expect((await save(s.adminA, "x", "معلومة من الأدمن")).status).toBe("published");
    expect((await save(s.empA, "x", "معلومة من موظف")).status).toBe("draft");
    const ap = await save(s.adminA, "x", "سياسة الخصم ١٠٪", "policy_draft");
    expect([ap.status, ap.kind]).toEqual(["draft", "policy_draft"]);
    await expect(review(s.adminA, ap.id, "publish")).rejects.toThrow(/use_approve_policy/);
  });

  it("editing a policy keeps the approved one in force until the new text is approved", async () => {
    const p = await save(s.adminA, "x", "الخصم الأقصى ١٠٪", "policy_draft");
    await review(s.adminA, p.id, "approve_policy");
    const r = await correct(s.adminA, p.id, "x", "الخصم الأقصى ١٥٪");
    expect(r.changed).toBe(true);
    expect((await row(p.id)).status).toBe("published");          // still the answer
    expect(await row(r.id)).toMatchObject({ status: "draft", kind: "policy_draft" });
    await review(s.adminA, r.id, "approve_policy");
    expect((await row(p.id)).status).toBe("superseded");
    expect(await row(r.id)).toMatchObject({ status: "published", kind: "policy" });
  });
});

describe("assistant failures", () => {
  const log = (uid: string, secret: string) =>
    asUser(db, uid, () => rpc(db, "ai_log_failure", [secret, s.wsA, uid, "chat.interpret", "not_configured"]));

  it("the server records each fallback; only admins of that workspace read them", async () => {
    await log(s.empA, SERVER_SECRET);
    await expect(log(s.empA, "wrong-secret-000000000000000")).rejects.toThrow(/forbidden/);
    const read = (uid: string) => asUser(db, uid, async () =>
      (await db.query("select reason from public.ai_failures where purpose = 'chat.interpret'")).rows.length);
    expect(await read(s.adminA)).toBeGreaterThanOrEqual(1);
    expect(await read(s.empA)).toBe(0);
    expect(await read(s.adminB)).toBe(0);
  });
});
