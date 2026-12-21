"use client";

/** Ticks or clears every `ids` checkbox in its own form (review queue, item 20). */
export function SelectAll({ label }: { label: string }) {
  return (
    <label className="select-all">
      <input type="checkbox" data-testid="select-all"
        onChange={(e) => {
          const form = e.currentTarget.form;
          form?.querySelectorAll<HTMLInputElement>('input[name="ids"]').forEach((c) => { c.checked = e.currentTarget.checked; });
        }} />
      {label}
    </label>
  );
}
