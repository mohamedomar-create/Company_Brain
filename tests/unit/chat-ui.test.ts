import { describe, expect, it } from "vitest";
import { editHref, quickChips } from "@/lib/chat/ui";
import { fmtTime } from "@/lib/format";

const keys = (lastCards: string[], online = true) => quickChips({ lastCards, online }).map((c) => c.key);

describe("quick chips change with context", () => {
  it("offers the everyday actions on a fresh chat", () => {
    expect(keys([])).toEqual(["tasks", "opps", "note", "newTask", "help"]);
  });
  it("after a task: see my tasks or add another", () => {
    expect(keys(["task"]).slice(0, 2)).toEqual(["tasks", "newTask"]);
  });
  it("after an opportunity: see opportunities or add another", () => {
    expect(keys(["opportunity"]).slice(0, 2)).toEqual(["opps", "newOpp"]);
  });
  it("offline: only things that can be written now and sent later (all prefill, nothing sent)", () => {
    const c = quickChips({ lastCards: ["task"], online: false });
    expect(c.map((x) => x.key)).toEqual(["note", "newTask", "newOpp"]);
    expect(c.every((x) => x.mode === "prefill")).toBe(true);
  });
});

describe("edit links", () => {
  it("open the created item where it can be changed", () => {
    expect(editHref("task", "a")).toBe("/work#task-a");
    expect(editHref("opportunity", "b")).toBe("/work?tab=opps#opp-b");
    expect(editHref("knowledge_draft", "c")).toBe("/knowledge?item=c");
  });
});

describe("message time", () => {
  it("shows Cairo time in the language's digits", () => {
    expect(fmtTime("2026-12-21T13:05:00Z", "ar")).toBe("٣:٠٥ م");
    expect(fmtTime("2026-12-21T06:30:00Z", "en")).toBe("8:30 AM");
  });
});
