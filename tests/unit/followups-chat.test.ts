import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { matchPeople, parseWorkCommand, promisedAmount, requestActions, serialIn } from "@/lib/domain/work";
import { fakeSb } from "./fake-sb";

const ai = vi.hoisted(() => ({ interpret: vi.fn(), answer: vi.fn() }));
vi.mock("@/lib/ai/config", () => ({ aiConfig: () => null }));
vi.mock("@/lib/ai/interpret", () => ({ interpret: ai.interpret }));
vi.mock("@/lib/ai/answer", () => ({ answer: ai.answer }));

const { handleMessage } = await import("@/lib/brain");

// Wednesday 16 Dec 2026, noon in Cairo: «الأحد» = 20 Dec, «بكرة» = 17 Dec.
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-16T10:00:00Z")); });
afterAll(() => vi.useRealTimers());
beforeEach(() => { ai.interpret.mockReset(); ai.interpret.mockResolvedValue({ ok: false, reason: "off" }); });

const NILE = { kind: "account", id: "acc-nile", name: "مستشفى النيل", match_length: 12 };
const PEOPLE = [
  { user_id: "u", display_name: "Manager", role: "manager" },
  { user_id: "a1", display_name: "أحمد سمير", role: "employee" },
  { user_id: "a2", display_name: "أحمد علي", role: "employee" },
  { user_id: "s1", display_name: "Sara Adel", role: "employee" },
];
const ctx = { workspaceId: "w", userId: "u", uiLang: "ar" as const };

function world(opts: { dir?: unknown[]; people?: typeof PEOPLE; tasks?: Record<string, unknown>[]; createTask?: (a: Record<string, unknown>) => unknown } = {}) {
  const pend: { id: string; payload: unknown; open: boolean }[] = [];
  const f = fakeSb({
    match_directory: () => opts.dir ?? [],
    create_account: (a) => ({ id: "acc-new", name: a.p_name, duplicate: false }),
    create_task: opts.createTask ?? ((a) => ({ id: "task-1", version: 1, status: a.p_assignee_id ? "pending_ack" : "open", duplicate: false })),
    task_action: (a) => ({ id: a.p_id, version: Number(a.p_version) + 1, status: "open" }),
    create_request: (a) => ({ id: "req-1", version: 1, status: "submitted", owner_id: null, owner_name: a.p_kind === "service" ? "Sara Adel" : null, duplicate: false }),
    create_pending: (a) => { pend.forEach((p) => (p.open = false)); pend.push({ id: `p${pend.length + 1}`, payload: a.p_payload, open: true }); return { id: `p${pend.length}` }; },
    claim_pending: (a) => {
      const p = pend.find((x) => x.id === a.p_id && x.open);
      if (!p) throw new Error("expired");
      p.open = false;
      return { id: p.id, payload: p.payload };
    },
  }, {
    pending_actions: () => pend.filter((p) => p.open).slice(-1).map((p) => ({ id: p.id, payload: p.payload })),
    memberships: opts.people ?? PEOPLE,
    tasks: opts.tasks ?? [],
  });
  const arg = (fn: string) => f.calls.find((c) => c.fn === fn)?.args;
  return { ...f, arg, fns: () => f.calls.map((c) => c.fn) };
}

describe("reading the new commands", () => {
  it.each([
    ["مهمة لأحمد: ابعت العرض بكرة", { type: "task", body: "ابعت العرض بكرة", assignee: "أحمد" }],
    ["مهمه لـ سارة: كلمي العميل", { type: "task", body: "كلمي العميل", assignee: "سارة" }],
    ["task for Sara: call the hospital", { type: "task", body: "call the hospital", assignee: "Sara" }],
    ["مهمة لنفسي: أراجع العقد", { type: "task", body: "أراجع العقد" }],
    ["طلب صيانة: مستشفى النيل جهاز الأكسجين بيصفر", { type: "request", kind: "service", body: "مستشفى النيل جهاز الأكسجين بيصفر" }],
    ["صيانة: جهاز بيفصل", { type: "request", kind: "service", body: "جهاز بيفصل" }],
    ["طلب: مستشفى النيل ٥ أجهزة", { type: "request", kind: "order", body: "مستشفى النيل ٥ أجهزة" }],
    ["order: Nile 5 units", { type: "request", kind: "order", body: "Nile 5 units" }],
    ["تحصيل: مستشفى النيل ٢٠٠ ألف الخميس", { type: "request", kind: "collection", body: "مستشفى النيل ٢٠٠ ألف الخميس" }],
    ["فكرة: خصم للمستشفيات الحكومية", { type: "request", kind: "idea", body: "خصم للمستشفيات الحكومية" }],
    ["العميل وعد يحول ٣٠٠ ألف الأحد", { type: "request", kind: "collection", body: "العميل وعد يحول ٣٠٠ ألف الأحد" }],
    ["They promised to pay 50k on Sunday", { type: "request", kind: "collection", body: "They promised to pay 50k on Sunday" }],
    ["قبلت المهمة", { type: "accept" }],
    ["accepted", { type: "accept" }],
  ])("%s", (text, expected) => {
    expect(parseWorkCommand(text)).toEqual(expected);
  });

  it("a promise without an amount, or an amount without a promise, is not a collection", () => {
    expect(parseWorkCommand("العميل وعد يزورنا الأحد")).toBeNull();
    expect(parseWorkCommand("الفاتورة ٣٠٠ ألف")).toBeNull();
    expect(parseWorkCommand("مهمة: أراجع العقد")).toEqual({ type: "task", body: "أراجع العقد" });
  });

  it("reads a promised amount, in pounds unless another currency is named", () => {
    expect(promisedAmount("وعد يحول ٣٠٠ ألف")).toEqual({ value: 300000, currency: "EGP" });
    expect(promisedAmount("will pay 50k")).toEqual({ value: 50000, currency: "EGP" });
    expect(promisedAmount("هيحول ٢ مليون")).toEqual({ value: 2000000, currency: "EGP" });
    expect(promisedAmount("وعد يدفع 15000 بكرة")).toEqual({ value: 15000, currency: "EGP" });
    expect(promisedAmount("promised to pay $2,000")).toEqual({ value: 2000, currency: "USD" });
    expect(promisedAmount("وعد يحول يوم ١٥")).toBeNull();
  });

  it("finds people by full name, first name, or a word of the name", () => {
    expect(matchPeople(PEOPLE, "أحمد سمير").map((p) => p.user_id)).toEqual(["a1"]);
    expect(matchPeople(PEOPLE, "احمد").map((p) => p.user_id)).toEqual(["a1", "a2"]);
    expect(matchPeople(PEOPLE, "sara").map((p) => p.user_id)).toEqual(["s1"]);
    expect(matchPeople(PEOPLE, "م/ أحمد علي").map((p) => p.user_id)).toEqual(["a2"]);
    expect(matchPeople(PEOPLE, "Omar")).toEqual([]);
  });

  it("offers request buttons by role", () => {
    expect(requestActions("submitted", { isOwner: false, isAdmin: true })).toEqual(["assign", "reject"]);
    expect(requestActions("assigned", { isOwner: true, isAdmin: false })).toEqual(["start", "complete", "reject"]);
    expect(requestActions("in_progress", { isOwner: true, isAdmin: false })).toEqual(["complete", "reject"]);
    expect(requestActions("assigned", { isOwner: false, isAdmin: false })).toEqual([]);
    expect(requestActions("completed", { isOwner: true, isAdmin: true })).toEqual([]);
  });

  it("reads a serial number in a service request", () => {
    expect(serialIn("جهاز أكسجين سيريال SN-4471 بيصفر")).toBe("SN-4471");
    expect(serialIn("serial: AB12")).toBe("AB12");
    expect(serialIn("جهاز بيصفر")).toBeNull();
  });
});

describe("«العميل وعد يحول ٣٠٠ ألف الأحد» (spec mandatory case)", () => {
  it("asks which customer, then records a promise for Sunday — never a receipt", async () => {
    const w = world();
    const q = await handleMessage(w.sb, ctx, "m1", "العميل وعد يحول ٣٠٠ ألف الأحد");
    expect(w.fns()).not.toContain("create_request");
    expect(q.content).toContain("أنهي عميل");

    const out = await handleMessage(w.sb, ctx, "m2", "مستشفى النيل");
    expect(w.arg("create_request")).toMatchObject({
      p_source_message_id: "m1", p_key: "req", p_kind: "collection", p_account_id: "acc-new",
      p_amount: 300000, p_currency: "EGP", p_promised_on: "2026-12-20",
    });
    expect(out.content).toContain("مش تحصيل");
    expect(out.content).toContain("٣٠٠٬٠٠٠");
    expect(out.meta.cards).toEqual([expect.objectContaining({ type: "request", kind: "collection", promised_on: "2026-12-20", created: true })]);
    // Nothing else is recorded: no task, no opportunity, no note.
    expect(w.fns().filter((f) => f.startsWith("create_") && f !== "create_pending" && f !== "create_account")).toEqual(["create_request"]);
  });

  it("a known customer and a named currency need no questions", async () => {
    const w = world({ dir: [NILE] });
    const out = await handleMessage(w.sb, { ...ctx, uiLang: "en" }, "m1", "مستشفى النيل وعدت تحول ٥٠ ألف جنيه يوم الخميس");
    expect(w.arg("create_request")).toMatchObject({ p_account_id: "acc-nile", p_amount: 50000, p_currency: "EGP", p_promised_on: "2026-12-17" });
    expect(out.content).toContain("not a payment received");
  });

  it("asks for the amount and the day when they are missing", async () => {
    const w = world({ dir: [NILE] });
    const q1 = await handleMessage(w.sb, ctx, "m1", "تحصيل: مستشفى النيل");
    expect(q1.content).toContain("المبلغ كام");
    const q2 = await handleMessage(w.sb, ctx, "m2", "٢٠٠ ألف");
    expect(q2.content).toContain("إمتى");
    await handleMessage(w.sb, ctx, "m3", "الخميس");
    expect(w.arg("create_request")).toMatchObject({ p_amount: 200000, p_promised_on: "2026-12-17", p_source_message_id: "m1" });
  });
});

describe("requests from chat", () => {
  it("records a service request and says who it went to", async () => {
    const w = world({ dir: [NILE] });
    const out = await handleMessage(w.sb, ctx, "m1", "طلب صيانة: مستشفى النيل جهاز أكسجين سيريال SN-4471 بيصفر");
    expect(w.arg("create_request")).toMatchObject({ p_kind: "service", p_account_id: "acc-nile", p_details: { serial: "SN-4471" } });
    expect(out.content).toContain("راح لـ Sara Adel");
  });

  it("with no route, says an admin will choose — it does not pretend someone has it", async () => {
    const w = world({ dir: [NILE] });
    const out = await handleMessage(w.sb, ctx, "m1", "طلب: مستشفى النيل ٥ أجهزة");
    expect(w.arg("create_request")).toMatchObject({ p_kind: "order", p_details: { quantity: 5 } });
    expect(out.content).toContain("الأدمن هيحدد");
  });

  it("an idea needs no customer", async () => {
    const w = world();
    await handleMessage(w.sb, ctx, "m1", "فكرة: خصم للمستشفيات الحكومية");
    expect(w.arg("create_request")).toMatchObject({ p_kind: "idea", p_account_id: null });
    expect(w.fns()).not.toContain("match_directory");
  });
});

describe("giving a task to someone", () => {
  it("a manager sends a dated task to one person", async () => {
    const w = world();
    const out = await handleMessage(w.sb, ctx, "m1", "مهمة لـ Sara: ابعت العرض بكرة");
    expect(w.arg("create_task")).toMatchObject({ p_assignee_id: "s1", p_title: "ابعت العرض", p_due_on: "2026-12-17" });
    expect(out.content).toContain("بعت لـ Sara Adel");
    expect(out.meta.cards).toEqual([expect.objectContaining({ type: "task", status: "pending_ack", created: true })]);
  });

  it("asks who when the name fits more than one person", async () => {
    const w = world();
    const q = await handleMessage(w.sb, ctx, "m1", "مهمة لأحمد: زور مستشفى النيل");
    expect(q.content).toContain("تقصد مين");
    expect(w.fns()).not.toContain("create_task");
    await handleMessage(w.sb, ctx, "m2", "2");
    expect(w.arg("create_task")).toMatchObject({ p_assignee_id: "a2", p_source_message_id: "m1" });
  });

  it("an employee is told how it works, and nothing is created", async () => {
    const w = world({ people: PEOPLE.map((p) => (p.user_id === "u" ? { ...p, role: "employee" } : p)) });
    const out = await handleMessage(w.sb, ctx, "m1", "مهمة لـ Sara: ابعت العرض");
    expect(out.content).toContain("المدير أو الأدمن");
    expect(w.fns()).not.toContain("create_task");
  });

  it("an unknown name is said plainly", async () => {
    const w = world();
    const out = await handleMessage(w.sb, ctx, "m1", "مهمة لعمر: ابعت العرض");
    expect(out.content).toContain("مالقيتش حد اسمه «عمر»");
  });

  it("someone outside the manager's team: refused in plain words", async () => {
    const w = world({ createTask: () => { throw new Error("forbidden"); } });
    const out = await handleMessage(w.sb, ctx, "m1", "مهمة لـ Sara: ابعت العرض");
    expect(out.content).toContain("مش مسموح لك تدي مهمة لـ Sara Adel");
  });

  it("«task for tomorrow: …» is the sender's own task", async () => {
    const w = world();
    await handleMessage(w.sb, { ...ctx, uiLang: "en" }, "m1", "task for tomorrow: call the hospital");
    expect(w.arg("create_task")).toMatchObject({ p_assignee_id: null, p_due_on: "2026-12-17" });
  });
});

describe("accepting a task in the chat", () => {
  it("accepts the one task waiting", async () => {
    const w = world({ tasks: [{ id: "t1", title: "زور مستشفى النيل", version: 1 }] });
    const out = await handleMessage(w.sb, ctx, "m1", "قبلت المهمة");
    expect(w.arg("task_action")).toMatchObject({ p_id: "t1", p_version: 1, p_action: "acknowledge" });
    expect(out.content).toContain("قبلت المهمة: «زور مستشفى النيل»");
  });

  it("asks which when several wait, and «كلهم» accepts them all", async () => {
    const w = world({ tasks: [{ id: "t1", title: "أ", version: 1 }, { id: "t2", title: "ب", version: 2 }] });
    const q = await handleMessage(w.sb, ctx, "m1", "قبلت");
    expect(q.content).toContain("أنهي مهمة");
    const out = await handleMessage(w.sb, ctx, "m2", "كلهم");
    expect(w.calls.filter((c) => c.fn === "task_action").map((c) => c.args.p_id)).toEqual(["t1", "t2"]);
    expect(out.content).toContain("قبلت ٢ مهام");
  });

  it("says so when nothing waits", async () => {
    const w = world();
    const out = await handleMessage(w.sb, ctx, "m1", "قبلت المهمة");
    expect(out.content).toContain("مفيش مهام مستنية");
  });
});
