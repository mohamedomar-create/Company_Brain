import { writeFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { fakeSb } from "./fake-sb";

const day = (n: number) => { const d = new Date(Date.UTC(2026, 11, 17 + n)); return d.toISOString().slice(0, 10); };
const people = [
  { user_id: "u0", display_name: "Mohamed Omar", department: null, active: true },
  { user_id: "u1", display_name: "منى عادل", department: "sales", active: true },
  { user_id: "u2", display_name: "عمرو سمير", department: "sales", active: true },
  { user_id: "u9", display_name: "E2E Employee A", department: "sales", active: true, is_test: true },
];
const opp = (id: string, account: string, stage: string, extra: Record<string, unknown> = {}) => ({
  id, description: "أجهزة تنفس صناعي", quantity: 4, value: null, currency: null, stage, version: 1, owner_id: "u1",
  account_id: account, product_id: "p1", next_action: "متابعة العرض", next_action_date: day(3), no_next_reason: null,
  updated_at: `${day(-1)}T09:00:00Z`, created_at: `${day(-10)}T09:00:00Z`,
  account: { name: account === "a1" ? "مستشفى الحياة" : "مستشفى النيل" }, product: { name: "جهاز تنفس صناعي" }, ...extra,
});
const { sb } = fakeSb(
  {
    pipeline_summary: () => [{ stage: "quotation", currency: "EGP", opportunities: 2, with_value: 1, total_value: 1250000 }],
    week_changes: () => [
      { at: `${day(-1)}T10:00:00Z`, actor_name: "منى عادل", entity: "opportunity", entity_id: "o1", action: "stage_changed",
        label: "مستشفى الحياة — أجهزة تنفس صناعي", detail: { from: "qualified", to: "quotation" } },
      { at: `${day(-2)}T10:00:00Z`, actor_name: "Mohamed Omar", entity: "knowledge_item", entity_id: "k2", action: "verify",
        label: "سياسة الخصم", detail: {} },
    ],
  },
  {
    memberships: people,
    tasks: [
      { id: "t1", title: "أبعت عرض السعر لمستشفى الحياة", due_on: day(-3), status: "open", version: 1, assignee_id: "u1", creator_id: "u0",
        opportunity_id: "o1", updated_at: `${day(-3)}T09:00:00Z`, done_at: null },
      { id: "t2", title: "زيارة قسم العناية", due_on: day(0), status: "open", version: 1, assignee_id: "u2", creator_id: "u2",
        opportunity_id: null, updated_at: `${day(0)}T09:00:00Z`, done_at: null },
      { id: "t3", title: "تأكيد الشحنة", due_on: day(-2), status: "done", version: 2, assignee_id: "u2", creator_id: "u2",
        opportunity_id: null, updated_at: `${day(-1)}T09:00:00Z`, done_at: `${day(-1)}T09:00:00Z` },
    ],
    opportunities: [
      opp("o1", "a1", "quotation", { value: 1250000, currency: "EGP" }),
      opp("o2", "a1", "identified", { updated_at: `${day(-30)}T09:00:00Z`, next_action_date: day(-5) }),
      opp("o3", "a2", "negotiation"),
      opp("o4", "a2", "won"),
      opp("o5", "a1", "identified", { description: "٥ اجهزة bipap", quantity: 5, owner_id: "u2", product_id: null }),
      opp("o6", "a2", "quotation", { description: "BiPAP للعناية المركزة", quantity: 2, value: 340000, currency: "EGP", owner_id: "u1", product_id: null }),
      opp("o7", "a2", "negotiation", { description: "جهازين bipap", quantity: 2, owner_id: "u0", product_id: null }),
    ],
    knowledge_items: [
      { id: "k1", title: "مستشفى الحياة بتفضل الدفع على 3 دفعات", content: "المدير المالي قال كده في الزيارة", kind: "observation",
        status: "draft", author_id: "u1", created_at: `${day(-1)}T09:00:00Z` },
      { id: "k2", title: "سياسة الخصم", content: "الخصم لا يزيد عن 10%", kind: "experience", status: "published", author_id: "u0",
        created_at: `${day(-20)}T09:00:00Z` },
    ],
    accounts: [{ id: "a1", name: "مستشفى الحياة", aliases: ["الحياة"] }, { id: "a2", name: "مستشفى النيل", aliases: null }],
    products: [{ id: "p1", name: "جهاز تنفس صناعي", aliases: null }],
  },
);

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: process.env.PREVIEW_LANG ?? "ar" }) }) }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, usePathname: () => "/dashboard" }));
vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: async () => sb,
  currentMember: async () => ({ userId: "u0", workspaceId: "w", role: "admin", displayName: "Mohamed Omar", locale: "ar", active: true }),
}));
vi.mock("@/lib/domain/dates", async (orig) => ({ ...(await orig<object>()), cairoToday: () => "2026-12-17" }));

describe("dashboard page", () => {
  it("renders every section from team data", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); // React warns that server-action forms need a server runtime
    const { default: DashboardPage } = await import("@/app/(app)/dashboard/page");
    const html = renderToStaticMarkup(await DashboardPage({ searchParams: Promise.resolve({}) }));
    if (process.env.PREVIEW_OUT) writeFileSync(process.env.PREVIEW_OUT, html);
    if (process.env.PREVIEW_LANG === "en") return;
    for (const id of ['id="decide"', 'id="pipeline"', 'id="team"', 'id="report"']) expect(html).toContain(id);
    expect(html).toContain("مستشفى الحياة بتفضل الدفع");  // draft waiting for review
    expect(html).toContain("أبعت عرض السعر");             // overdue task
    expect(html).toContain("منى عادل");                    // team row
    expect(html).toMatch(/١ مهمة متأخرة/);
    expect(html).toContain('id="lines"');
    expect(html).toContain("BIPAP");                 // briefing
    // Item 23: what changed this week, and test accounts nowhere in the team table or report.
    expect(html).toContain('data-testid="week-changes"');
    expect(html).toContain("اتنقلت لـ عرض سعر");
    expect(html).toContain("سياسة الخصم");
    expect(html).not.toContain("E2E Employee A");
    // Item 9: product-line cards and the briefing's top line count in Arabic digits, never Latin ones.
    const lines = html.slice(html.indexOf('id="lines"'));
    for (const card of lines.split('data-testid="product-line"').slice(1)) expect(card.slice(0, 1500)).not.toMatch(/<b>[0-9]/);
    expect(html).not.toMatch(/\([0-9]+ فرصة مفتوحة\)/);
  });
});
