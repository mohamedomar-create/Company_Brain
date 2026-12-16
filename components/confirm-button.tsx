"use client";

/**
 * A submit button that asks first (cancel a task, close an opportunity).
 * With `onlyIf`, it asks only when that form field holds one of the listed values.
 */
export function ConfirmButton({ label, confirmText, className = "btn small ghost danger", name, value, onlyIf }: {
  label: string; confirmText: string; className?: string; name?: string; value?: string;
  onlyIf?: { field: string; values: string[] };
}) {
  return (
    <button className={className} name={name} value={value}
      onClick={(e) => {
        const current = onlyIf ? new FormData(e.currentTarget.form ?? undefined).get(onlyIf.field) : null;
        if (onlyIf && !onlyIf.values.includes(String(current))) return;
        if (!window.confirm(confirmText)) e.preventDefault();
      }}>
      {label}
    </button>
  );
}
