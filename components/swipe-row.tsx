"use client";
import { useRef, useState } from "react";

/**
 * A task row you can swipe on a phone (Phase 4): towards the reading direction = done, back = tomorrow.
 * The swipe only submits the row's own forms (ids `done-<id>` / `later-<id>`), the same forms the buttons use,
 * so the server rules and the 5-second Undo stay the same. Completing (by swipe or by the tick) hides the row
 * at once; the page then reloads with the Undo toast.
 */
export function SwipeRow({ id, labels, className, testId, children }: {
  id: string; labels: { done?: string; later?: string }; className: string; testId: string; children: React.ReactNode;
}) {
  const start = useRef<{ x: number; y: number; dir: number } | null>(null);
  const [dx, setDx] = useState(0);
  const [gone, setGone] = useState(false);
  const THRESHOLD = 88;

  const submit = (form: "done" | "later") => {
    const el = document.getElementById(`${form}-${id}`) as HTMLFormElement | null;
    if (!el) return;
    if (form === "done") setGone(true);
    el.requestSubmit();
  };

  return (
    <li id={`task-${id}`} data-testid={testId}
      className={`${className} swipe${gone ? " leaving" : ""}${dx ? " dragging" : ""}`}
      onSubmitCapture={(e) => {
        const s = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        if (s?.value === "complete") setGone(true); // optimistic: the row leaves before the server answers
      }}
      onTouchStart={(e) => {
        const t = e.touches[0];
        start.current = { x: t.clientX, y: t.clientY, dir: document.documentElement.dir === "rtl" ? -1 : 1 };
      }}
      onTouchMove={(e) => {
        const s = start.current; if (!s) return;
        const t = e.touches[0];
        const mx = t.clientX - s.x, my = t.clientY - s.y;
        if (!dx && Math.abs(my) > Math.abs(mx)) { start.current = null; return; } // a scroll, not a swipe
        const fwd = mx * s.dir;
        if ((fwd > 0 && !labels.done) || (fwd < 0 && !labels.later)) return;
        setDx(Math.max(-120, Math.min(120, mx)));
      }}
      onTouchEnd={() => {
        const s = start.current; start.current = null;
        if (!s) { setDx(0); return; }
        const fwd = dx * s.dir;
        setDx(0);
        if (fwd > THRESHOLD) submit("done");
        else if (fwd < -THRESHOLD) submit("later");
      }}
      style={{ "--dx": `${dx}px` } as React.CSSProperties}>
      {labels.done && <span className="swipe-hint done" aria-hidden>{labels.done}</span>}
      {labels.later && <span className="swipe-hint later" aria-hidden>{labels.later}</span>}
      <div className="swipe-body">{children}</div>
    </li>
  );
}
