import { undoReview } from "@/app/(app)/knowledge/actions";
import { UndoToast } from "@/components/undo-toast";
import { fmtNumber } from "@/lib/format";
import type { Dict } from "@/lib/i18n";

type SP = Record<string, string | string[] | undefined>;
const str = (v: SP[string]) => (typeof v === "string" ? v : undefined);

/** After publish/archive: "Published · Undo" for 5 seconds; after an undo: whether it worked. */
export function KnowledgeUndo({ d, sp, back }: { d: Dict; sp: SP; back: string }) {
  const u = d.kUndo;
  const undone = str(sp.undone);
  if (undone !== undefined) {
    return Number(undone) > 0
      ? <p className="flash" role="status" data-testid="undone">{u.undone}</p>
      : <p className="flash error" role="alert" data-testid="undone">{u.notUndone}</p>;
  }
  const ua = str(sp.ua);
  const ids = (str(sp.undo) ?? "").split(",").filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  if ((ua !== "publish" && ua !== "archive") || ids.length === 0) return null;
  const message = ids.length > 1 ? u[`${ua}N`].replace("{n}", fmtNumber(ids.length, d.lang)) : u[ua];
  return (
    <UndoToast message={message} undoLabel={u.undo} action={undoReview} fields={{ ids: ids.join(","), back }}
      clear={["ok", "undo", "ua", "bulk", "n", "skip"]} />
  );
}
