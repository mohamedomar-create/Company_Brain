import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { fakeSb } from "./fake-sb";

// An admin's own policy draft, an employee's draft, and a published note.
const notes = [
  { id: "k1", title: "سياسة المرتجعات", content: "المرتجع خلال ١٤ يوم", kind: "policy_draft", status: "draft", verification: "unverified",
    author_id: "u0", created_at: "2026-12-16T09:00:00Z", updated_at: "2026-12-16T09:00:00Z", observed_at: "2026-12-16T09:00:00Z", supersedes_id: null },
  { id: "k2", title: "مستشفى الحياة بتدفع على ٣ دفعات", content: "مستشفى الحياة بتدفع على ٣ دفعات", kind: "observation", status: "draft",
    verification: "unverified", author_id: "u1", created_at: "2026-12-15T09:00:00Z", updated_at: "2026-12-15T09:00:00Z",
    observed_at: "2026-12-15T09:00:00Z", supersedes_id: null },
  { id: "k3", title: "الخصم لا يزيد عن ١٠٪", content: "الخصم لا يزيد عن ١٠٪", kind: "observation", status: "published",
    verification: "verified", author_id: "u0", created_at: "2026-12-01T09:00:00Z", updated_at: "2026-12-01T09:00:00Z",
    observed_at: "2026-12-01T09:00:00Z", supersedes_id: null },
];
const { sb } = fakeSb({ pipeline_summary: () => [] }, {
  knowledge_items: (q) => {
    const status = q.ops.find(([op, a]) => op === "eq" && a[0] === "status")?.[1][1];
    return status ? notes.filter((n) => n.status === status) : notes;
  },
  memberships: [{ user_id: "u0", display_name: "Admin", department: null, active: true },
    { user_id: "u1", display_name: "منى", department: "sales", active: true }],
  tasks: [], opportunities: [], accounts: [], products: [], ai_failures: [], ai_usage: [],
});

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "ar" }) }) }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, usePathname: () => "/" }));
vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: async () => sb,
  currentMember: async () => ({ userId: "u0", workspaceId: "w", role: "admin", displayName: "Admin", locale: "ar", active: true }),
}));
vi.mock("@/lib/domain/dates", async (orig) => ({ ...(await orig<object>()), cairoToday: () => "2026-12-17" }));

describe("one count for notes awaiting review", () => {
  it("the dashboard and the Knowledge page show the same number, including the admin's own drafts", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { default: Dashboard } = await import("@/app/(app)/dashboard/page");
    const { default: Knowledge } = await import("@/app/(app)/knowledge/page");
    const dash = renderToStaticMarkup(await Dashboard({ searchParams: Promise.resolve({}) }));
    const know = renderToStaticMarkup(await Knowledge({ searchParams: Promise.resolve({}) }));
    const dashCount = dash.match(/data-testid="review-count"[^>]*>([\d٠-٩]+)</)?.[1];
    const knowCount = know.match(/data-testid="review-count"[^>]*>([\d٠-٩]+)</)?.[1];
    expect(dashCount).toBe("٢");
    expect(knowCount).toBe("٢");
  });
});
