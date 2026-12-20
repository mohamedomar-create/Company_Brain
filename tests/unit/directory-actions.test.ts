import { beforeEach, describe, expect, it, vi } from "vitest";

// Item 25: archive/restore customers and products from Settings; merge any two names.
const rpc = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: async () => ({ rpc }),
}));

const form = (v: Record<string, string>) => { const f = new FormData(); for (const [k, x] of Object.entries(v)) f.set(k, x); return f; };
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

beforeEach(() => { rpc.mockReset(); rpc.mockResolvedValue({ data: {}, error: null }); });

describe("setDirectoryActive", () => {
  it("archives a customer and restores it", async () => {
    const { setDirectoryActive } = await import("@/app/(app)/admin/actions");
    await expect(setDirectoryActive(form({ kind: "account", id: A, active: "false" }))).rejects.toThrow("dir=archived");
    expect(rpc).toHaveBeenLastCalledWith("set_account_active", { p_id: A, p_active: false });
    await expect(setDirectoryActive(form({ kind: "account", id: A, active: "true" }))).rejects.toThrow("dir=restored");
    expect(rpc).toHaveBeenLastCalledWith("set_account_active", { p_id: A, p_active: true });
  });
  it("archives a product", async () => {
    const { setDirectoryActive } = await import("@/app/(app)/admin/actions");
    await expect(setDirectoryActive(form({ kind: "product", id: B, active: "false" }))).rejects.toThrow("dir=archived");
    expect(rpc).toHaveBeenLastCalledWith("set_product_active", { p_id: B, p_active: false });
  });
  it("says so when the database refuses", async () => {
    const { setDirectoryActive } = await import("@/app/(app)/admin/actions");
    rpc.mockResolvedValueOnce({ data: null, error: { message: "forbidden" } });
    await expect(setDirectoryActive(form({ kind: "account", id: A, active: "false" }))).rejects.toThrow("dir=failed");
  });
});

describe("mergeDirectory", () => {
  it("refuses to merge an entry into itself", async () => {
    const { mergeDirectory } = await import("@/app/(app)/admin/actions");
    await expect(mergeDirectory(form({ kind: "account", keep: A, drop: A }))).rejects.toThrow("dir=invalid");
    expect(rpc).not.toHaveBeenCalled();
    await expect(mergeDirectory(form({ kind: "account", keep: A, drop: B }))).rejects.toThrow("dir=merged");
  });
});
