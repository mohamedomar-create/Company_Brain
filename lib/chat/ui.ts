/**
 * Phase 4 chat: what the quick chips above the composer offer, given what just happened.
 * Pure so it is unit-tested; labels and texts come from the dictionary.
 */
export type ChipContext = {
  /** Card types on the newest Brain reply (empty when there is none). */
  lastCards: string[];
  online: boolean;
};
export type ChipKey = "tasks" | "opps" | "note" | "help" | "newTask" | "newOpp";
export type Chip = { key: ChipKey; mode: "send" | "prefill" };

const CHIP_MODE: Record<ChipKey, Chip["mode"]> = {
  tasks: "send", opps: "send", help: "send", note: "prefill", newTask: "prefill", newOpp: "prefill",
};
const chips = (...keys: ChipKey[]): Chip[] => keys.map((key) => ({ key, mode: CHIP_MODE[key] }));

export function quickChips(c: ChipContext): Chip[] {
  // Offline: only what can be written now and sent later.
  if (!c.online) return chips("note", "newTask", "newOpp");
  if (c.lastCards.includes("task")) return chips("tasks", "newTask", "note", "opps");
  if (c.lastCards.includes("opportunity")) return chips("opps", "newOpp", "newTask", "tasks");
  if (c.lastCards.includes("knowledge_draft")) return chips("note", "tasks", "opps");
  if (c.lastCards.includes("knowledge_source")) return chips("note", "tasks", "opps", "help");
  return chips("tasks", "opps", "note", "newTask", "help");
}

/** Items the chat created that can be undone or edited, with where "Edit" opens them. */
export function editHref(type: string, id: string): string {
  if (type === "task") return `/work#task-${id}`;
  if (type === "opportunity") return `/work?tab=opps#opp-${id}`;
  if (type === "request") return `/work?tab=requests#req-${id}`;
  return `/knowledge?item=${id}`;
}
