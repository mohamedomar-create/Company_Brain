"use client";
import { useEffect, useState } from "react";

/**
 * "خلصت المهمة · تراجع" for 5 seconds after completing a task (item 13). Undo sends the task back with the
 * version the server returned, so it cannot undo someone else's later change. After 5 seconds the toast goes
 * and the address loses its undo parameters, so a reload does not bring it back.
 */
export function UndoToast({ message, undoLabel, id, version, back, action, seconds = 5 }: {
  message: string; undoLabel: string; id: string; version: number; back: string;
  action: (f: FormData) => void | Promise<void>; seconds?: number;
}) {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    if (left <= 0) {
      const url = new URL(window.location.href);
      for (const k of ["ok", "undo", "uv"]) url.searchParams.delete(k);
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
      return;
    }
    const t = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);
  if (left <= 0) return null;
  return (
    <form action={action} className="toast" role="status" data-testid="undo-toast">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="version" value={version} />
      <input type="hidden" name="back" value={back} />
      <span>{message}</span>
      <button className="btn small" name="action" value="reopen" data-testid="undo">{undoLabel}</button>
      <span className="toast-bar" style={{ "--undo-seconds": `${seconds}s` } as React.CSSProperties} aria-hidden />
    </form>
  );
}
