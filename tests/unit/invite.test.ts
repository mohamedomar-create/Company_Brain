import { beforeEach, describe, expect, it, vi } from "vitest";

// Item 24: the invite form names the field and the problem.
const rpc = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: async () => ({ rpc }) }));

const form = (v: Record<string, string>) => { const f = new FormData(); for (const [k, x] of Object.entries(v)) f.set(k, x); return f; };
const ok = { email: "  Sara@TotalCare-EG.com ", displayName: "سارة", role: "employee" };

beforeEach(() => { rpc.mockReset(); rpc.mockResolvedValue({ data: { status: "invited" }, error: null }); });

describe("inviteMember", () => {
  it("normalises the email and invites", async () => {
    const { inviteMember } = await import("@/app/(app)/admin/actions");
    expect(await inviteMember(null, form(ok))).toEqual({ ok: true });
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_email: "sara@totalcare-eg.com", p_display_name: "سارة" });
  });
  it("names a bad email or a missing name without calling the database", async () => {
    const { inviteMember } = await import("@/app/(app)/admin/actions");
    expect(await inviteMember(null, form({ ...ok, email: "sara@" }))).toEqual({ ok: false, error: "email" });
    expect(await inviteMember(null, form({ ...ok, displayName: "  " }))).toEqual({ ok: false, error: "name" });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("tells an existing member apart from an open invitation", async () => {
    const { inviteMember } = await import("@/app/(app)/admin/actions");
    rpc.mockResolvedValueOnce({ data: null, error: { message: "already_member" } });
    expect(await inviteMember(null, form(ok))).toEqual({ ok: false, error: "member" });
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'duplicate key value violates unique constraint "invitations_one_open_per_email"' } });
    expect(await inviteMember(null, form(ok))).toEqual({ ok: false, error: "open" });
  });
});
