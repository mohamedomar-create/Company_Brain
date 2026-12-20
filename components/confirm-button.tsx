"use client";
import { useRef } from "react";

/**
 * A submit button that asks first (cancel a task, close an opportunity, archive a note), in the app's own
 * dialog and language, never the browser's confirm box. The real submit button sits inside the dialog, so the
 * form receives its name/value exactly as before. With `onlyIf`, it asks only when that form field holds one of
 * the listed values; otherwise it submits straight away.
 */
export function ConfirmButton({ label, confirmText, className = "btn small ghost danger", name, value, onlyIf, keepLabel, cancelLabel }: {
  label: string; confirmText: string; className?: string; name?: string; value?: string;
  onlyIf?: { field: string; values: string[] }; keepLabel?: string; cancelLabel?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const direct = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button type="button" className={className} data-testid="confirm-open"
        onClick={(e) => {
          const form = e.currentTarget.form;
          const current = onlyIf && form ? new FormData(form).get(onlyIf.field) : null;
          if (onlyIf && !onlyIf.values.includes(String(current))) { direct.current?.click(); return; }
          dialog.current?.showModal();
        }}>
        {label}
      </button>
      <button ref={direct} hidden name={name} value={value} tabIndex={-1} aria-hidden />
      <dialog ref={dialog} className="dialog" data-testid="confirm-dialog" aria-label={label}>
        <p>{confirmText}</p>
        <div className="dialog-actions">
          <button className="btn small danger" name={name} value={value} data-testid="confirm-yes"
            onClick={() => dialog.current?.close()}>{keepLabel ?? label}</button>
          <button type="button" className="btn ghost small" data-testid="confirm-no" onClick={() => dialog.current?.close()}>
            {cancelLabel ?? "✕"}
          </button>
        </div>
      </dialog>
    </>
  );
}
