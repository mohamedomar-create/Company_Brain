import { describe, expect, it, vi } from "vitest";
import { fakeSb } from "./fake-sb";

const state: { sb: ReturnType<typeof fakeSb> | null } = { sb: null };
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); } }));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: async () => state.sb!.sb }));

const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const id = "6f1c2b8e-3f4a-4c2d-9b1e-0a1b2c3d4e5f";

describe("moveStage", () => {
  it("saves the next action first, then moves the stage with the new version", async () => {
    state.sb = fakeSb({
      update_opportunity: () => ({ id, version: 4, changed: true }),
      set_opportunity_stage: () => ({ id, version: 5, stage: "quotation" }),
    });
    const { moveStage } = await import("@/app/(app)/work/actions");
    await expect(moveStage(form({ id, version: "3", stage: "quotation", nextAction: "ابعت العرض", nextDate: "2026-12-20", back: "/work?tab=opps" })))
      .rejects.toThrow("REDIRECT /work?tab=opps&ok=updated");
    expect(state.sb.calls.map((c) => c.fn)).toEqual(["update_opportunity", "set_opportunity_stage"]);
    expect(state.sb.calls[0].args).toMatchObject({ p_version: 3, p_patch: { next_action: "ابعت العرض", next_action_date: "2026-12-20", no_next_reason: null } });
    expect(state.sb.calls[1].args).toMatchObject({ p_version: 4, p_stage: "quotation" });
  });

  it("closing as won needs no next action and does not touch it", async () => {
    state.sb = fakeSb({ set_opportunity_stage: () => ({ id, version: 4, stage: "won" }) });
    const { moveStage } = await import("@/app/(app)/work/actions");
    await expect(moveStage(form({ id, version: "3", stage: "won", outcome: "اتمضى العقد", nextAction: "x", nextDate: "" })))
      .rejects.toThrow("ok=updated");
    expect(state.sb.calls.map((c) => c.fn)).toEqual(["set_opportunity_stage"]);
  });

  it("shows the server's reason when the move is refused", async () => {
    state.sb = fakeSb({ set_opportunity_stage: () => { throw new Error("next_action_required"); } });
    const { moveStage } = await import("@/app/(app)/work/actions");
    await expect(moveStage(form({ id, version: "3", stage: "quotation", nextDate: "" }))).rejects.toThrow("error=next_action_required");
  });
});
