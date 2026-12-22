/** Shown while a page loads (Phase 4: skeletons instead of blank screens). Decorative: screen readers hear "loading". */
export function PageSkeleton({ variant = "list", inline = false }: { variant?: "list" | "chat" | "dashboard"; inline?: boolean }) {
  const Tag = inline ? "div" : "main"; // inside the layout there is already one <main>
  return (
    <Tag className="page" aria-busy="true">
      <div className={`page-inner${variant === "dashboard" ? " wide" : ""}`}>
        <span className="visually-hidden" role="status">…</span>
        <div className="skeleton" aria-hidden data-testid="skeleton">
          {variant === "dashboard" && <span className="bone block" />}
          <span className="bone narrow" />
          {variant === "chat"
            ? [0, 1, 2].map((i) => <span key={i} className={`bone ${i % 2 ? "narrow" : "wide"}`} />)
            : <div className="sheet skeleton">{[0, 1, 2, 3, 4].map((i) => <span key={i} className={`bone ${i % 2 ? "narrow" : "wide"}`} />)}</div>}
        </div>
      </div>
    </Tag>
  );
}
