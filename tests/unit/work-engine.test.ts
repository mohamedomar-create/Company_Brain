import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSb } from "./fake-sb";

const ai = vi.hoisted(() => ({ on: false, interpret: vi.fn(), answer: vi.fn() }));
vi.mock("@/lib/ai/config", () => ({ aiConfig: () => (ai.on ? { model: "m" } : null) }));
vi.mock("@/lib/ai/interpret", () => ({ interpret: ai.interpret }));
vi.mock("@/lib/ai/answer", () => ({ answer: ai.answer }));

const { handleMessage } = await import("@/lib/brain");

// Wednesday 16 Dec 2026, noon in Cairo.
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-16T10:00:00Z")); });
afterAll(() => vi.useRealTimers());
beforeEach(() => { ai.on = false; ai.interpret.mockReset(); });

const ctx = { workspaceId: "w", userId: "u", uiLang: "ar" as const };
const NILE = { kind: "account", id: "acc-nile", name: "مستشفى النيل", match_length: 12 };
const BIPAP = { kind: "product", id: "prd-bipap", name: "BiPAP", match_length: 5 };

/** RPC handlers with a working pending store (create → open row → claim once). */
function world(dir: unknown[] = [], extraTables: Parameters<typeof fakeSb>[1] = {}) {
  const pend: { id: string; payload: unknown; open: boolean }[] = [];
  const f = fakeSb({
    match_directory: () => dir,
    find_accounts: () => [],
    create_opportunity: () => ({ id: "opp-1", version: 1, task_id: "task-1", duplicate: false }),
    create_task: (a) => ({ id: "task-9", version: 1, status: "open", duplicate: false, ...(a.p_title === "dup" ? { duplicate: true } : {}) }),
    create_account: (a) => ({ id: "acc-new", name: a.p_name, duplicate: false }),
    create_pending: (a) => { pend.forEach((p) => (p.open = false)); pend.push({ id: `p${pend.length + 1}`, payload: a.p_payload, open: true }); return { id: `p${pend.length}` }; },
    claim_pending: (a) => {
      const p = pend.find((x) => x.id === a.p_id && x.open);
      if (!p) throw new Error("expired");
      p.open = false;
      return { id: p.id, payload: p.payload };
    },
    update_opportunity: () => ({ id: "opp-1", version: 3, changed: true }),
    correct_knowledge: (a) => ({ id: "k2", title: a.p_content, changed: true, status: "published" }),
  }, {
    pending_actions: () => pend.filter((p) => p.open).slice(-1).map((p) => ({ id: p.id, payload: p.payload })),
    accounts: [{ id: "acc-2", name: "مستشفى النيل التخصصي" }],
    ...extraTables,
  });
  return { ...f, pend, fn: () => f.calls.map((c) => c.fn) };
}

describe("opportunities from chat (no AI)", () => {
  it("creates the opportunity and its dated follow-up from one message", async () => {
    const w = world([NILE, BIPAP]);
    const out = await handleMessage(w.sb, ctx, "m1", "فرصة: مستشفى النيل محتاجة ١٠ أجهزة BiPAP، وهتابع معاهم يوم الخميس");
    const call = w.calls.find((c) => c.fn === "create_opportunity")!.args;
    expect(call).toMatchObject({
      p_source_message_id: "m1", p_key: "opp", p_account_id: "acc-nile", p_product_id: "prd-bipap",
      p_description: "مستشفى النيل محتاجة ١٠ أجهزة BiPAP", p_quantity: 10, p_value: null, p_currency: null,
      p_followup_title: "هتابع معاهم", p_followup_due: "2026-12-17",
    });
    expect(out.meta.cards?.map((c) => c.type)).toEqual(["opportunity", "task"]);
    expect(out.content).toContain("الخميس");
    expect(out.content).toContain("سجلت فرصة — مستشفى النيل محتاجة"); // name not repeated
  });

  it("asks for the customer when none is recognised, then creates it from the typed name", async () => {
    const w = world([]);
    const q = await handleMessage(w.sb, ctx, "m1", "فرصة: مستشفى الشفا محتاجة ٣ أجهزة أكسجين");
    expect(q.content).toContain("اكتب اسم العميل");
    expect(w.fn()).not.toContain("create_opportunity");
    const out = await handleMessage(w.sb, ctx, "m2", "مستشفى الشفا");
    expect(w.calls.find((c) => c.fn === "create_account")!.args).toMatchObject({ p_name: "مستشفى الشفا" });
    // The record keeps the original message as its source (exactly-once key), not the answer.
    expect(w.calls.find((c) => c.fn === "create_opportunity")!.args).toMatchObject({ p_source_message_id: "m1", p_account_id: "acc-new", p_quantity: 3 });
    expect(out.content).toContain("ضفت «مستشفى الشفا»");
  });

  it("offers buttons when two customers match, and a tap completes it", async () => {
    const other = { ...NILE, id: "acc-2", name: "مستشفى النيل التخصصي" };
    const w = world([NILE, other]);
    const q = await handleMessage(w.sb, ctx, "m1", "فرصة: مستشفى النيل محتاجة ٢ جهاز");
    const card = q.meta.cards![0] as { type: string; pending_id: string; options: { value: string }[] };
    expect(card.type).toBe("choice");
    expect(card.options.map((o) => o.value)).toEqual(["account:acc-nile", "account:acc-2"]);
    const out = await handleMessage(w.sb, ctx, "m2", "مستشفى النيل التخصصي", { pendingId: card.pending_id, value: "account:acc-2" });
    expect(w.calls.find((c) => c.fn === "create_opportunity")!.args).toMatchObject({ p_account_id: "acc-2", p_quantity: 2 });
    expect(out.meta.cards?.[0]).toMatchObject({ type: "opportunity", title: "مستشفى النيل التخصصي" });
  });

  it("refuses a tapped option that was not offered, or a stale question", async () => {
    const w = world([NILE, { ...NILE, id: "acc-2" }]);
    const q = await handleMessage(w.sb, ctx, "m1", "فرصة: مستشفى النيل محتاجة ٢ جهاز");
    const pid = (q.meta.cards![0] as { pending_id: string }).pending_id;
    const forged = await handleMessage(w.sb, ctx, "m2", "x", { pendingId: pid, value: "account:acc-evil" });
    expect(forged.content).toContain("انتهى");
    const stale = await handleMessage(w.sb, ctx, "m3", "x", { pendingId: "00000000-0000-0000-0000-000000000000", value: "account:acc-2" });
    expect(stale.content).toContain("انتهى");
    expect(w.fn()).not.toContain("claim_pending");
    expect(w.fn()).not.toContain("create_opportunity");
  });

  it("a second tap on the same question does not create twice", async () => {
    const w = world([NILE, { ...NILE, id: "acc-2", name: "ب" }]);
    const q = await handleMessage(w.sb, ctx, "m1", "فرصة: مستشفى النيل محتاجة ٢ جهاز");
    const pid = (q.meta.cards![0] as { pending_id: string }).pending_id;
    await handleMessage(w.sb, ctx, "m2", "أ", { pendingId: pid, value: "account:acc-nile" });
    const again = await handleMessage(w.sb, ctx, "m3", "أ", { pendingId: pid, value: "account:acc-nile" });
    expect(again.content).toContain("انتهى");
    expect(w.fn().filter((f) => f === "create_opportunity")).toHaveLength(1);
  });

  it("keeps a price only with an explicit currency", async () => {
    const w = world([NILE]);
    await handleMessage(w.sb, ctx, "m1", "فرصة: مستشفى النيل ٥ أجهزة بـ ٣٥٠ ألف جنيه");
    expect(w.calls.find((c) => c.fn === "create_opportunity")!.args).toMatchObject({ p_value: 350000, p_currency: "EGP" });
    const w2 = world([NILE]);
    await handleMessage(w2.sb, ctx, "m1", "فرصة: مستشفى النيل ٥ أجهزة بـ ٣٥٠ ألف");
    expect(w2.calls.find((c) => c.fn === "create_opportunity")!.args).toMatchObject({ p_value: null, p_currency: null });
  });
});

describe("tasks from chat", () => {
  it("removes the date from the title and resolves it in Cairo time", async () => {
    const w = world();
    const out = await handleMessage(w.sb, ctx, "m1", "فكرني أبعت العرض بكرة");
    expect(w.calls.find((c) => c.fn === "create_task")!.args).toMatchObject({ p_title: "أبعت العرض", p_due_on: "2026-12-17", p_assignee_id: null });
    expect(out.meta.cards?.[0]).toMatchObject({ type: "task", due_on: "2026-12-17" });
  });

  it("asks which day when the weekday is today", async () => {
    const w = world();
    const q = await handleMessage(w.sb, ctx, "m1", "مهمة: أكلم المورد يوم الأربع");
    const card = q.meta.cards![0] as { pending_id: string; options: { value: string }[] };
    expect(card.options.map((o) => o.value)).toEqual(["date:2026-12-16", "date:2026-12-23"]);
    expect(w.fn()).not.toContain("create_task");
    // Typing the option number works too.
    await handleMessage(w.sb, ctx, "m2", "٢");
    expect(w.calls.find((c) => c.fn === "create_task")!.args).toMatchObject({ p_source_message_id: "m1", p_due_on: "2026-12-23", p_title: "أكلم المورد" });
  });

  it("never saves a past date silently: asks «تحطه النهارده؟» (item 14)", async () => {
    const w = world();
    const q = await handleMessage(w.sb, ctx, "m1", "مهمة: أبعت التقرير يوم 10/12/2026");
    expect(q.content).toContain("الميعاد ده فات");
    expect(w.fn()).not.toContain("create_task");
    const card = q.meta.cards![0] as { pending_id: string; options: { value: string }[] };
    expect(card.options.map((o) => o.value)).toEqual(["date:2026-12-16", "date:2026-12-10"]);
    await handleMessage(w.sb, ctx, "m2", "حطها النهارده", { pendingId: card.pending_id, value: "date:2026-12-16" });
    expect(w.calls.find((c) => c.fn === "create_task")!.args).toMatchObject({ p_due_on: "2026-12-16" });
  });

  it("keeps the past date when the member chooses to", async () => {
    const w = world();
    const q = await handleMessage(w.sb, ctx, "m1", "مهمة: أبعت التقرير يوم 10/12/2026");
    const card = q.meta.cards![0] as { pending_id: string };
    await handleMessage(w.sb, ctx, "m2", "سيبها", { pendingId: card.pending_id, value: "date:2026-12-10" });
    expect(w.calls.find((c) => c.fn === "create_task")!.args).toMatchObject({ p_due_on: "2026-12-10" });
  });

  it("an unrelated message during a date question is handled normally", async () => {
    const w = world();
    await handleMessage(w.sb, ctx, "m1", "مهمة: أكلم المورد يوم الأربع");
    const out = await handleMessage(w.sb, ctx, "m2", "مساعدة");
    expect(out.content).toContain("فرصة");
    expect(w.fn()).not.toContain("claim_pending");
  });
});

describe("lists and corrections", () => {
  it("summarises my tasks by due state", async () => {
    const w = world([], { tasks: [
      { id: "t1", title: "a", due_on: "2026-12-15", status: "open", assignee_id: "u" },
      { id: "t2", title: "b", due_on: "2026-12-16", status: "open", assignee_id: "u" },
      { id: "t3", title: "c", due_on: null, status: "pending_ack", assignee_id: "u" },
      { id: "t4", title: "d", due_on: "2026-12-18", status: "open", assignee_id: "u" },
    ] });
    const out = await handleMessage(w.sb, ctx, "m1", "مهامي");
    expect(out.content).toContain("عندك ٤ مهمة");
    expect(out.content).toContain("الجاية: ١");
    expect(out.content).toContain("النهارده: ١");
    expect(out.content).toContain("متأخرة: ١");
    expect(out.content).toContain("مستنية تأكيدك: ١");
    expect(w.queries.find((q) => q.table === "tasks")!.ops).toContainEqual(["eq", ["assignee_id", "u"]]);
  });

  it("«مهامي النهارده» shows today's tasks, not every open task (item 19)", async () => {
    const w = world([], { tasks: [
      { id: "t1", title: "a", due_on: "2026-12-15", status: "open", assignee_id: "u" },
      { id: "t2", title: "b", due_on: "2026-12-16", status: "open", assignee_id: "u" },
      { id: "t4", title: "d", due_on: "2026-12-18", status: "open", assignee_id: "u" },
      { id: "t5", title: "e", due_on: null, status: "open", assignee_id: "u" },
    ] });
    const out = await handleMessage(w.sb, ctx, "m1", "مهامي النهارده");
    expect(out.content).toBe("عندك ١ مهمة النهارده. وفيه ١ متأخرة من قبل كده.");
    expect(out.meta.cards?.map((c) => (c as { id: string }).id)).toEqual(["t2", "t1"]);
  });

  it("the «فرصي المفتوحة» shortcut lists my open opportunities (item 18)", async () => {
    const w = world([], { opportunities: [{ id: "o1", description: "١٠ أجهزة BiPAP", quantity: 10, value: null, currency: null,
      stage: "qualified", next_action_date: null, account: { name: "مستشفى النيل" } }] });
    const out = await handleMessage(w.sb, ctx, "m1", "فرصي المفتوحة");
    expect(out.content).not.toMatch(/بيتجهز/);
    expect(out.meta.cards).toEqual([expect.objectContaining({ type: "opportunity", id: "o1", title: "مستشفى النيل" })]);
  });

  it("groups overdue tasks by person (rows already limited by RLS)", async () => {
    const w = world([], {
      tasks: [{ id: "t1", title: "a", due_on: "2026-12-01", status: "open", assignee_id: "u1" },
              { id: "t2", title: "b", due_on: "2026-12-02", status: "open", assignee_id: "u1" },
              { id: "t3", title: "c", due_on: "2026-12-03", status: "in_progress", assignee_id: "u2" }],
      memberships: [{ user_id: "u1", display_name: "سارة" }, { user_id: "u2", display_name: "علي" }],
    });
    const out = await handleMessage(w.sb, ctx, "m1", "مين عنده مهام متأخرة؟");
    expect(out.content).toContain("سارة: ٢");
    expect(out.content).toContain("علي: ١");
  });

  it("corrects the quantity of the opportunity shown in the last reply", async () => {
    const w = world([], {
      messages: [{ meta: { cards: [{ type: "opportunity", id: "opp-1" }] } }],
      opportunities: [{ id: "opp-1", version: 2, quantity: 10, description: "BiPAP", value: null, currency: null, stage: "identified", account: { name: "مستشفى النيل" } }],
    });
    const out = await handleMessage(w.sb, ctx, "m5", "مش ١٠ أجهزة، هما ٦");
    expect(w.calls.find((c) => c.fn === "update_opportunity")!.args).toEqual({
      p_id: "opp-1", p_version: 2, p_patch: { quantity: 6 }, p_source_message_id: "m5",
    });
    expect(out.content).toContain("من ١٠ لـ ٦");
  });

  it("asks which opportunity when several match, and says so when none does", async () => {
    const rows = [1, 2].map((n) => ({ id: `opp-${n}`, version: 1, quantity: 10, description: `d${n}`, account: { name: `A${n}` } }));
    const w = world([], { messages: [], opportunities: rows });
    const q = await handleMessage(w.sb, ctx, "m1", "مش ١٠، هما ٦");
    expect((q.meta.cards![0] as { options: unknown[] }).options).toHaveLength(2);
    expect(w.fn()).not.toContain("update_opportunity");
    const none = world([], { messages: [], opportunities: [] });
    const n = await handleMessage(none.sb, ctx, "m1", "مش ١٠، هما ٦");
    expect(n.content).toContain("مالقيتش");
  });
});

describe("without the AI: offer, never guess", () => {
  const off = () => ai.interpret.mockResolvedValue({ ok: false, reason: "off" });
  function offWorld(dir: unknown[] = []) {
    const w = world(dir);
    const rpc = w.sb.rpc as unknown as ReturnType<typeof vi.fn>;
    const base = rpc.getMockImplementation() as (fn: string, args: Record<string, unknown>) => Promise<unknown>;
    rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) =>
      fn === "search_knowledge" ? (w.calls.push({ fn, args }), { data: [], error: null })
      : fn === "save_knowledge_draft" ? (w.calls.push({ fn, args }), { data: { id: "n1", title: args.p_title, status: "draft", kind: "observation", duplicate: false }, error: null })
      : base(fn, args));
    return w;
  }

  it("asks what to record for the spec's example message, then records the opportunity + follow-up once", async () => {
    off();
    const w = offWorld([NILE, BIPAP]);
    const q = await handleMessage(w.sb, ctx, "m1", "مستشفى النيل محتاجة ١٠ أجهزة BiPAP وعرض سعر الخميس");
    const card = q.meta.cards![0] as { pending_id: string; options: { value: string }[] };
    expect(card.options.map((o) => o.value)).toEqual(["rec:opp", "rec:task", "rec:note", "rec:no"]);
    expect(w.fn()).not.toContain("create_opportunity");
    await handleMessage(w.sb, ctx, "m2", "سجلها فرصة", { pendingId: card.pending_id, value: "rec:opp" });
    await handleMessage(w.sb, ctx, "m3", "سجلها فرصة", { pendingId: card.pending_id, value: "rec:opp" }); // double tap
    const creates = w.calls.filter((c) => c.fn === "create_opportunity");
    expect(creates).toHaveLength(1);
    expect(creates[0].args).toMatchObject({
      p_source_message_id: "m1", p_account_id: "acc-nile", p_quantity: 10, p_value: null,
      p_description: "مستشفى النيل محتاجة ١٠ أجهزة BiPAP", p_followup_title: "عرض سعر", p_followup_due: "2026-12-17",
    });
  });

  it("can save it as a note, or record nothing", async () => {
    off();
    const w = offWorld([NILE]);
    const q = await handleMessage(w.sb, ctx, "m1", "مستشفى النيل بتدفع بعد ٦٠ يوم");
    const pid = (q.meta.cards![0] as { pending_id: string }).pending_id;
    const out = await handleMessage(w.sb, ctx, "m2", "سجلها معلومة", { pendingId: pid, value: "rec:note" });
    expect(w.calls.find((c) => c.fn === "save_knowledge_draft")!.args).toMatchObject({ p_source_message_id: "m1", p_content: "مستشفى النيل بتدفع بعد ٦٠ يوم" });
    expect(out.meta.cards?.[0]).toMatchObject({ type: "knowledge_draft" });
    const w2 = offWorld([NILE]);
    const q2 = await handleMessage(w2.sb, ctx, "m1", "مستشفى النيل بتدفع بعد ٦٠ يوم");
    const no = await handleMessage(w2.sb, ctx, "m2", "لا", { pendingId: (q2.meta.cards![0] as { pending_id: string }).pending_id, value: "rec:no" });
    expect(no.content).toContain("مش هسجل");
    expect(w2.fn().filter((f) => f.startsWith("create_") && f !== "create_pending")).toEqual([]);
  });
});

describe("AI hints are grounded in the message", () => {
  beforeEach(() => { ai.on = true; });
  const interp = (work: Record<string, unknown>, intent = "opportunity.create") => ({
    ok: true, value: { intent, note_title: null, note_content: null, search_query: null, reply: ".",
      work: { account: null, product: null, description: null, quantity: null, value: null, currency: null, follow_up: null, when: null, ...work } },
  });

  it("drops a price, quantity or date the employee did not write", async () => {
    const w = world([NILE]);
    ai.interpret.mockResolvedValue(interp({ account: "مستشفى النيل", description: "عايزين أجهزة تنفس", quantity: 7, value: 90000, currency: "EGP", when: "يوم الأحد" }));
    await handleMessage(w.sb, ctx, "m1", "مستشفى النيل عايزين أجهزة تنفس");
    expect(w.calls.find((c) => c.fn === "create_opportunity")!.args).toMatchObject({
      p_account_id: "acc-nile", p_quantity: null, p_value: null, p_currency: null, p_followup_due: null, p_key: "ai:opp",
    });
  });

  it("keeps values that are in the message and resolves the date on the server", async () => {
    const w = world([NILE]);
    ai.interpret.mockResolvedValue(interp({ account: "مستشفى النيل", description: "٤ أجهزة BiPAP", quantity: 4, value: 1.2, currency: "usd", follow_up: "أبعت العرض", when: "بكرة" }));
    const out = await handleMessage(w.sb, ctx, "m1", "مستشفى النيل عايزين ٤ أجهزة BiPAP بـ 1.2 مليون دولار وهبعتلهم العرض بكرة");
    expect(w.calls.find((c) => c.fn === "create_opportunity")!.args).toMatchObject({
      p_quantity: 4, p_value: 1200000, p_currency: "USD", p_followup_title: "أبعت العرض", p_followup_due: "2026-12-17",
    });
    expect(out.meta.ai).toBe(true);
  });

  it("creates a task from the model's description with the server's date", async () => {
    const w = world();
    ai.interpret.mockResolvedValue(interp({ description: "أتصل بالدكتور علي", when: "الخميس" }, "task.create"));
    await handleMessage(w.sb, ctx, "m1", "لازم أتصل بالدكتور علي الخميس");
    expect(w.calls.find((c) => c.fn === "create_task")!.args).toMatchObject({ p_title: "أتصل بالدكتور علي", p_due_on: "2026-12-17", p_key: "ai:task" });
  });
});

describe("«مش X، Y» corrections go to the item the user touched last", () => {
  const note = { id: "k1", title: "مستشفى الأمل بتدفع بعد ٤٥ يوم", content: "مستشفى الأمل بتدفع بعد ٤٥ يوم", status: "published", kind: "observation" };
  const opp45 = { id: "opp-1", version: 2, quantity: 45, description: "كمامات", value: null, currency: null, stage: "identified", account: { name: "مستشفى النيل" } };

  const noteWorld = (messages: Record<string, unknown>[], opportunities: Record<string, unknown>[] = []) =>
    world([], { messages, knowledge_items: [note], opportunities });

  it("«مش 45 يوم، هي 30» corrects the note to 30, keeping its digit style, with before and after", async () => {
    const w = noteWorld([{ meta: { cards: [{ type: "knowledge_draft", id: "k1", title: note.title }] } }]);
    const out = await handleMessage(w.sb, ctx, "m7", "مش 45 يوم، هي 30");
    const call = w.calls.find((c) => c.fn === "correct_knowledge")!;
    expect(call.args).toMatchObject({ p_id: "k1", p_content: "مستشفى الأمل بتدفع بعد ٣٠ يوم" });
    expect(w.fn()).not.toContain("update_opportunity");
    expect(out.content).toContain("٤٥");
    expect(out.content).toContain("٣٠");
    expect(out.meta.cards![0]).toMatchObject({ type: "knowledge_draft", id: "k2" });
  });

  it("the most recently shown item wins over older ones", async () => {
    const w = noteWorld([
      { meta: { cards: [{ type: "knowledge_source", id: "k1", title: note.title }] } },
      { meta: { cards: [{ type: "opportunity", id: "opp-1" }] } },
    ], [opp45]);
    await handleMessage(w.sb, ctx, "m8", "مش ٤٥، ٣٠");
    expect(w.fn()).toContain("correct_knowledge");
    expect(w.fn()).not.toContain("update_opportunity");
  });

  it("asks which one when the last reply showed a note and a deal with that number", async () => {
    const w = noteWorld([{ meta: { cards: [{ type: "knowledge_draft", id: "k1", title: note.title }, { type: "opportunity", id: "opp-1" }] } }], [opp45]);
    const q = await handleMessage(w.sb, ctx, "m9", "مش 45، 30");
    expect((q.meta.cards![0] as { options: { value: string }[] }).options.map((o) => o.value)).toEqual(["note:k1", "opp:opp-1"]);
    expect(w.fn()).not.toContain("correct_knowledge");
    const done = await handleMessage(w.sb, ctx, "m10", "2");
    expect(w.calls.find((c) => c.fn === "update_opportunity")!.args).toMatchObject({ p_patch: { quantity: 30 } });
    expect(done.content).toContain("٣٠");
  });

  it("says plainly when nothing it knows has that number", async () => {
    const w = world([], { messages: [], knowledge_items: [], opportunities: [] });
    const out = await handleMessage(w.sb, ctx, "m11", "مش 45 يوم، هي 30");
    expect(out.content).toContain("مالقيتش");
    expect(out.content).toContain("٤٥");
  });
});
