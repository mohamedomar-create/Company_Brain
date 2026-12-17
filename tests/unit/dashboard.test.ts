import { describe, expect, it } from "vitest";
import { briefing, clusters, facts, stageCounts, teamRows, weekReport, weekly, type DNote, type DOpp, type DTask } from "@/lib/dashboard/build";

const today = "2026-12-17";
const task = (p: Partial<DTask>): DTask => ({
  id: crypto.randomUUID(), title: "t", due_on: null, status: "open", version: 1, assignee_id: "u1", creator_id: "u1",
  opportunity_id: null, updated_at: `${today}T08:00:00Z`, done_at: null, ...p,
});
const opp = (p: Partial<DOpp>): DOpp => ({
  id: crypto.randomUUID(), description: "Ventilators", quantity: 2, value: null, currency: null, stage: "identified", version: 1,
  owner_id: "u1", account_id: "a1", product_id: null, next_action: null, next_action_date: null, no_next_reason: null,
  updated_at: `${today}T08:00:00Z`, created_at: `${today}T08:00:00Z`, ...p,
});
const note = (p: Partial<DNote>): DNote => ({
  id: crypto.randomUUID(), title: "n", content: "", kind: "observation", status: "published", author_id: "u1",
  created_at: `${today}T08:00:00Z`, ...p,
});

describe("dashboard facts", () => {
  it("splits overdue, today and stale correctly", () => {
    const f = facts({
      today,
      tasks: [task({ due_on: "2026-12-10" }), task({ due_on: today }), task({ due_on: "2026-12-01", status: "done" }), task({ due_on: "2026-12-20" })],
      opps: [opp({ updated_at: "2026-11-20T00:00:00Z" }), opp({ next_action_date: "2026-12-16" }), opp({}), opp({ stage: "won", updated_at: "2026-01-01T00:00:00Z" })],
      notes: [note({ status: "draft" }), note({ status: "draft", kind: "policy" }), note({ created_at: "2026-11-01T00:00:00Z" })],
    });
    expect(f.overdue).toHaveLength(1);
    expect(f.dueToday).toHaveLength(1);
    expect(f.openTasks).toHaveLength(3);
    expect(f.openOpps).toHaveLength(3);
    expect(f.stale).toHaveLength(2); // untouched 27 days + next action date passed; closed deals never stale
    expect(f.drafts).toHaveLength(1);
    expect(f.newNotes).toHaveLength(2);
  });

  it("counts open stages only", () => {
    const counts = stageCounts([opp({ stage: "identified" }), opp({ stage: "identified" }), opp({ stage: "quotation" })]);
    expect(counts.find((c) => c.stage === "identified")?.count).toBe(2);
    expect(counts.some((c) => c.stage === ("won" as never))).toBe(false);
  });
});

describe("team rows", () => {
  it("puts people with overdue work first and skips inactive people", () => {
    const rows = teamRows({
      today,
      people: [
        { user_id: "u1", display_name: "Amr", department: null, active: true },
        { user_id: "u2", display_name: "Mona", department: null, active: true },
        { user_id: "u3", display_name: "Old", department: null, active: false },
      ],
      tasks: [task({ assignee_id: "u2", due_on: "2026-12-01" }), task({ assignee_id: "u1", status: "done", done_at: `${today}T09:00:00Z` })],
      opps: [opp({ owner_id: "u1" })],
    });
    expect(rows.map((r) => r.name)).toEqual(["Mona", "Amr"]);
    expect(rows[0]).toMatchObject({ overdue: 1, open: 1 });
    expect(rows[1]).toMatchObject({ doneWeek: 1, opps: 1 });
  });
});

describe("grouping similar information", () => {
  it("brings a customer's deals, linked tasks and notes mentioning any of its names together", () => {
    const o = opp({ account_id: "a1" });
    const list = clusters({
      key: "account_id",
      entries: [
        { id: "a1", name: "مستشفى الحياة", aliases: ["الحياة"] },
        { id: "a2", name: "Nile Clinic", aliases: null },
        { id: "a3", name: "Quiet", aliases: null },
      ],
      opps: [o],
      tasks: [task({ opportunity_id: o.id }), task({ opportunity_id: o.id, status: "done" })],
      notes: [note({ content: "زرت الحياة النهارده والمدير طلب عرض" }), note({ title: "Visit to Nile Clinic" })],
    });
    expect(list.map((c) => c.id)).toEqual(["a1", "a2"]);
    expect(list[0]).toMatchObject({ weight: 3 + 2 + 1 });
    expect(list[0].tasks).toHaveLength(1);
  });
});

describe("weekly activity", () => {
  it("buckets the last 8 weeks, oldest first", () => {
    const w = weekly({
      today,
      opps: [opp({ created_at: `${today}T01:00:00Z` }), opp({ created_at: "2026-01-01T00:00:00Z" })],
      tasks: [task({ status: "done", done_at: "2026-12-05T10:00:00Z" })],
      notes: [note({ created_at: "2026-10-26T10:00:00Z" })],
    });
    expect(w).toHaveLength(8);
    expect(w.at(-1)).toMatchObject({ count: 1 });
    expect(w.at(-2)).toMatchObject({ count: 1 });
    expect(w[0]).toMatchObject({ start: "2026-10-23", count: 1 });
  });
});

describe("briefing", () => {
  it("is calm when there is nothing", () => {
    const f = facts({ today, tasks: [], opps: [], notes: [] });
    expect(briefing("en", f, [], [], true).map((s) => s.text).join("")).toMatch(/All quiet/);
  });
  it("links each number and never says 'and 0'", () => {
    const f = facts({ today, tasks: [task({ due_on: "2026-12-01" })], opps: [opp({})], notes: [] });
    const segs = briefing("ar", f, ["EGP 1,000"], ["منى"], true);
    const text = segs.map((s) => s.text).join("");
    expect(text).toContain("1 مهمة متأخرة");
    expect(text).not.toContain("0 ");
    expect(segs.find((s) => s.href === "#decide")?.hot).toBe(true);
    expect(segs.some((s) => s.href === "#pipeline")).toBe(true);
  });
});

describe("week report", () => {
  it("lists what each person recorded in the last 7 days, newest first, and keeps quiet people", () => {
    const people = [
      { user_id: "u1", display_name: "Amr", department: null, active: true },
      { user_id: "u2", display_name: "Mona", department: null, active: true },
    ];
    const r = weekReport({
      today, people,
      notes: [note({ author_id: "u2", title: "new price list", created_at: "2026-12-16T10:00:00Z" }), note({ author_id: "u2", created_at: "2026-12-01T10:00:00Z" })],
      opps: [opp({ owner_id: "u2", created_at: "2026-12-17T07:00:00Z" })],
      tasks: [task({ assignee_id: "u2", status: "done", done_at: "2026-12-11T10:00:00Z" }), task({ assignee_id: "u2", status: "done", done_at: "2026-12-10T10:00:00Z" })],
    });
    expect(r.map((x) => x.name)).toEqual(["Mona", "Amr"]);
    expect(r[0]).toMatchObject({ notes: 1, opps: 1, done: 1 });
    expect(r[0].lines[0].kind).toBe("opp");
    expect(r[1].lines).toHaveLength(0);
  });
});
