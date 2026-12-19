import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, connect, rpc, seed, type Seed } from "./helpers";

let db: Client;
let s: Seed;

beforeAll(async () => {
  db = await connect();
  s = await seed(db);
});
afterAll(async () => db?.end());

type Saved = { id: string; title: string; status: string; kind: string; duplicate: boolean };
type Hit = { id: string; title: string; content: string; status: string; verification: string; corrected: boolean; author_name: string };

/** Post a chat message as `uid` and save it as knowledge, like the Brain does. */
async function note(uid: string, content: string, kind = "observation"): Promise<Saved> {
  const p = await asUser(db, uid, () =>
    rpc<{ message_id: string }>(db, "post_message", [`k-${randomUUID()}`, `سجل معلومة: ${content}`]));
  return asUser(db, uid, () => rpc<Saved>(db, "save_knowledge_draft", [p.message_id, content.slice(0, 40), content, kind]));
}
const search = (uid: string, q: string, limit = 5) =>
  asUser(db, uid, async () => (await db.query("select * from public.search_knowledge($1, $2)", [q, limit])).rows as Hit[]);
const review = (uid: string, id: string, action: string) =>
  asUser(db, uid, () => rpc<{ status: string; kind: string; verification: string }>(db, "review_knowledge", [id, action]));
const correct = (uid: string, id: string, title: string, content: string) =>
  asUser(db, uid, () => rpc<{ id: string; changed: boolean }>(db, "correct_knowledge", [id, title, content]));

describe("search normalization", () => {
  it.each([
    ["أَحْمد إسماعيل آمال ٱلنور", "احمد اسماعيل امال النور"],
    ["مستشفى الشفاءة", "مستشفي الشفاءه"],
    ["مسؤول، رئيس؟ «نعم»", "مسوول رييس نعم"],
    ["١٢٣ ۴۵۶ BiPAP", "123 456 bipap"],
    ["مـــستشفى", "مستشفي"],
  ])("%s → %s", async (input, out) => {
    const { rows } = await db.query("select private.normalize_search($1) as n", [input]);
    expect(rows[0].n).toBe(out);
  });

  it("drops question words and strips Arabic prefixes from query terms", async () => {
    const { rows } = await db.query("select private.search_terms($1) as t",
      ["إيه اللي نعرفه عن الـ BiPAP بالمستشفى وللدكتور؟"]);
    expect((rows[0].t as string[]).sort()).toEqual(["bipap", "دكتور", "مستشفي"].sort());
  });
});

describe("capture rules", () => {
  it("keeps employee notes as private drafts and publishes admin notes", async () => {
    const e = await note(s.empA, "مستشفى الاختبار بتستلم يوم الاتنين");
    const a = await note(s.adminA, "نصيحة: دايما اتصل بالعميل قبل التوريد بيوم");
    expect(e).toMatchObject({ status: "draft", duplicate: false });
    expect(a).toMatchObject({ status: "published", duplicate: false });
  });

  it("keeps policies as drafts even when an admin writes them, and refuses 'policy' directly", async () => {
    const p = await note(s.adminA, "أي خصم فوق ١٠٪ محتاج موافقة المدير المالي", "policy_draft");
    expect(p).toMatchObject({ status: "draft", kind: "policy_draft" });
    const msg = await asUser(db, s.adminA, () => rpc<{ message_id: string }>(db, "post_message", [`k-${randomUUID()}`, "x"]));
    await expect(asUser(db, s.adminA, () => rpc(db, "save_knowledge_draft", [msg.message_id, "t", "c", "policy"])))
      .rejects.toThrow(/forbidden/);
  });
});

describe("permission-aware search", () => {
  let draft: Saved;
  beforeAll(async () => {
    draft = await note(s.empA, "مستشفى البحر بتدفع الفواتير بعد ٦٠ يوم من التوريد");
  });

  it("finds the author's own draft", async () => {
    const hits = await search(s.empA, "مستشفى البحر بتدفع بعد قد إيه؟");
    expect(hits.map((h) => h.id)).toContain(draft.id);
    expect(hits[0]).toMatchObject({ status: "draft", verification: "unverified" });
  });

  it("never shows someone else's draft, in search or by direct read", async () => {
    expect(await search(s.empA2, "مستشفى البحر بتدفع")).toEqual([]);
    const direct = await asUser(db, s.empA2, async () =>
      (await db.query("select 1 from public.knowledge_items where id = $1", [draft.id])).rowCount);
    expect(direct).toBe(0);
  });

  it("lets admins review drafts directly but not see them in search answers", async () => {
    const direct = await asUser(db, s.adminA, async () =>
      (await db.query("select 1 from public.knowledge_items where id = $1", [draft.id])).rowCount);
    expect(direct).toBe(1);
    expect((await search(s.adminA, "مستشفى البحر بتدفع")).map((h) => h.id)).not.toContain(draft.id);
  });

  it("shows published knowledge to the whole workspace, with the author's name", async () => {
    await review(s.adminA, draft.id, "publish");
    const hits = await search(s.empA2, "مستشفي البحر بتدفع امتى؟");
    expect(hits[0]).toMatchObject({ id: draft.id, status: "published" });
    expect(hits[0].author_name).toMatch(/^emp-a-/);
  });

  it("never crosses workspaces, even for published items", async () => {
    expect(await search(s.adminB, "مستشفى البحر بتدفع")).toEqual([]);
    const direct = await asUser(db, s.adminB, async () =>
      (await db.query("select 1 from public.knowledge_items where workspace_id = $1", [s.wsA])).rowCount);
    expect(direct).toBe(0);
  });

  it("abstains on unrelated questions and on questions made only of filler words", async () => {
    expect(await search(s.empA2, "سعر جهاز الرنين المغناطيسي في أسوان كام؟")).toEqual([]);
    expect(await search(s.empA2, "إيه ده؟")).toEqual([]);
    expect(await search(s.empA2, "   ")).toEqual([]);
  });

  it("returns at most 5 results whatever limit is asked", async () => {
    for (let i = 0; i < 7; i++) await note(s.adminA, `جهاز الحد الأقصى رقم ${i} في المخزن`);
    expect(await search(s.adminA, "جهاز الحد الأقصى المخزن", 50)).toHaveLength(5);
  });

  it("refuses anonymous callers", async () => {
    await expect(asUser(db, null, async () => {
      await db.query("set local role anon");
      return db.query("select * from public.search_knowledge('x', 5)");
    })).rejects.toThrow(/permission denied/);
  });
});

describe("corrections keep history and change answers", () => {
  it("replaces a draft with a new version; search shows only the new text", async () => {
    const v1 = await note(s.empA, "مستشفى الوادي بتدفع بعد ٦٠ يوم");
    const r = await correct(s.empA, v1.id, "مستشفى الوادي", "مستشفى الوادي بتدفع بعد ٩٠ يوم");
    expect(r.changed).toBe(true);

    const hits = await search(s.empA, "مستشفى الوادي بتدفع");
    expect(hits[0].id).toBe(r.id);
    expect(hits.map((h) => h.id)).not.toContain(v1.id); // the old version never answers
    expect(hits[0]).toMatchObject({ corrected: true });
    expect(hits[0].content).toContain("٩٠");

    const history = await asUser(db, s.empA, async () =>
      (await db.query("select id, status, content from public.knowledge_history($1)", [r.id])).rows);
    expect(history.map((h) => h.status)).toEqual(["draft", "superseded"]);
    expect(history[1].content).toContain("٦٠");

    const ev = await db.query("select data from public.events where entity_id = $1 and action = 'corrected'", [r.id]);
    expect(ev.rows[0].data.previous_id).toBe(v1.id);
  });

  it("refuses to correct an old version (stale) and allows only one successor", async () => {
    const v1 = await note(s.empA, "مستشفى الجبل بتستلم الخميس");
    await correct(s.empA, v1.id, "مستشفى الجبل", "مستشفى الجبل بتستلم الأربع");
    await expect(correct(s.empA, v1.id, "مستشفى الجبل", "مستشفى الجبل بتستلم السبت"))
      .rejects.toThrow(/stale_version/);
  });

  it("lets only admins correct published knowledge; an author's change resets verification", async () => {
    const v1 = await note(s.empA, "مستشفى السهل محتاجة فاتورة إلكترونية");
    await review(s.adminA, v1.id, "publish");
    await review(s.adminA, v1.id, "verify");
    await expect(correct(s.empA, v1.id, "x", "y")).rejects.toThrow(/forbidden/);
    await expect(correct(s.empA2, v1.id, "x", "y")).rejects.toThrow(/forbidden/);
    const r = await correct(s.adminA, v1.id, "مستشفى السهل", "مستشفى السهل محتاجة فاتورة إلكترونية وختم");
    const row = (await db.query("select status, verification, author_id from public.knowledge_items where id = $1", [r.id])).rows[0];
    expect(row).toEqual({ status: "published", verification: "verified", author_id: s.empA });

    const draft = await note(s.empA, "معلومة للتعديل");
    const r2 = await correct(s.empA, draft.id, "معلومة", "معلومة بعد التعديل");
    const row2 = (await db.query("select verification from public.knowledge_items where id = $1", [r2.id])).rows[0];
    expect(row2.verification).toBe("unverified");
  });

  it("does not let another workspace correct anything", async () => {
    const v1 = await note(s.adminA, "معلومة في مساحة A");
    await expect(correct(s.adminB, v1.id, "x", "y")).rejects.toThrow(/not_found/);
  });

  it("rejects empty corrections and is a no-op when nothing changed", async () => {
    const v1 = await note(s.empA, "معلومة ثابتة");
    await expect(correct(s.empA, v1.id, "any title", "  ")).rejects.toThrow(/invalid/);
    const same = await correct(s.empA, v1.id, v1.title, "معلومة ثابتة");
    expect(same).toMatchObject({ id: v1.id, changed: false });
  });
});

describe("review and policy approval", () => {
  it("lets only admins publish or verify", async () => {
    const d = await note(s.empA, "معلومة مستنية مراجعة");
    await expect(review(s.empA, d.id, "publish")).rejects.toThrow(/forbidden/);
    await expect(review(s.empA2, d.id, "publish")).rejects.toThrow(/forbidden/);
    await expect(review(s.adminA, d.id, "verify")).rejects.toThrow(/not_published/);
    await expect(review(s.adminB, d.id, "publish")).rejects.toThrow(/not_found/);
  });

  it("turns a policy draft into an official policy only through approval", async () => {
    const p = await note(s.empA, "مفيش توريد من غير أمر شراء موقع", "policy_draft");
    await expect(review(s.adminA, p.id, "publish")).rejects.toThrow(/use_approve_policy/);
    expect(await review(s.adminA, p.id, "approve_policy"))
      .toMatchObject({ status: "published", kind: "policy", verification: "verified" });
    const ev = await db.query("select count(*)::int as n from public.events where entity_id = $1 and action = 'approve_policy'", [p.id]);
    expect(ev.rows[0].n).toBe(1);
  });

  it("lets an author archive their own draft but not published knowledge; archived items leave search", async () => {
    const d = await note(s.empA, "مستشفى التلال بتفضل الإيميل");
    await review(s.empA, d.id, "archive");
    expect(await search(s.empA, "مستشفى التلال بتفضل")).toEqual([]);
    const pub = await note(s.empA, "مستشفى الهضبة بتفضل التليفون");
    await review(s.adminA, pub.id, "publish");
    await expect(review(s.empA, pub.id, "archive")).rejects.toThrow(/forbidden/);
  });

  it("lets an admin restore an archived item to where it was", async () => {
    const pub = await note(s.adminA, "مستشفى الربوة بتدفع بعد ٤٥ يوم");
    await review(s.adminA, pub.id, "archive");
    expect(await search(s.empA, "الربوة")).toEqual([]);
    await expect(review(s.empA, pub.id, "restore")).rejects.toThrow(/forbidden/);
    const r = await review(s.adminA, pub.id, "restore");
    expect(r.status).toBe("published");
    expect((await search(s.empA, "الربوة")).map((h) => h.id)).toEqual([pub.id]);
    await expect(review(s.adminA, pub.id, "restore")).rejects.toThrow(/not_archived/);

    const d = await note(s.empA, "مستشفى السهل بتفضل الفاكس");
    await review(s.empA, d.id, "archive");
    expect((await review(s.adminA, d.id, "restore")).status).toBe("draft");
  });

  it("keeps Arabic digits searchable", async () => {
    const n = await note(s.adminA, "مستشفى المرج بتدفع بعد ٩٠ يوم");
    const row = await asUser(db, s.adminA, async () =>
      (await db.query("select search_text from public.knowledge_items where id = $1", [n.id])).rows[0]);
    expect(row.search_text).toContain("90");
    expect((await search(s.empA, "مستشفى المرج 90"))[0].id).toBe(n.id);
  });

  it("cannot be bypassed by writing the table directly", async () => {
    const d = await note(s.empA, "معلومة محمية");
    await expect(asUser(db, s.empA, () =>
      db.query("update public.knowledge_items set status = 'published' where id = $1", [d.id])))
      .rejects.toThrow(/permission denied/);
  });
});
