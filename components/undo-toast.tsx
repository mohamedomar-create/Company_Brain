"use client";
import { useEffect, useState } from "react";

/**
 * "Done · Undo" for 5 seconds after completing a task (item 13), publishing or archiving notes (Phase 4).
 * The hidden fields say exactly what to take back (a task's version, the note ids), so an undo can never
 * reverse someone else's later change. After 5 seconds the toast goes and the address loses its undo
 * parameters, so a reload does not bring it back.
 */
export function UndoToast({ message, undoLabel, action, fields, clear = ["ok", "undo", "uv", "ua"], seconds = 5 }: {
  message: string; undoLabel: string; action: (f: FormData) => void | Promise<void>;
  fields: Record<string, string>; clear?: string[]; seconds?: number;
}) {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    if (left <= 0) {
      const url = new URL(window.location.href);
      for (const k of clear) url.searchParams.delete(k);
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
      return;
    }
    const t = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [left, clear]);
  if (left <= 0) return null;
  return (
    <form action={action} className="toast" role="status" data-testid="undo-toast">
      {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <span>{message}</span>
      <button className="btn small" data-testid="undo">{undoLabel}</button>
      <span className="toast-bar" style={{ "--undo-seconds": `${seconds}s` } as React.CSSProperties} aria-hidden />
    </form>
  );
}
