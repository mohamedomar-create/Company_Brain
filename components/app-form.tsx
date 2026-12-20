"use client";
import { useRef, useState, type ReactNode } from "react";

export type FormMessages = { fieldError: string; fieldNames: Record<string, string>; problems: Record<string, string> };
/** A date field that should not silently be in the past (item 14): asks «الميعاد ده فات — تحطه النهارده؟». */
export type PastCheck = { field: string; today: string; text: string; useToday: string; keep: string };

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/** Which problem a field has, in the same words the server uses (lib/forms.ts). */
function problemOf(el: Field): string | null {
  const v = el.validity;
  if (el.required && !v.valueMissing && "value" in el && el.value.trim() === "") return "required";
  if (v.valid) return null;
  if (v.valueMissing) return el instanceof HTMLSelectElement ? "choose" : "required";
  if (el.type === "email" && v.typeMismatch) return "email";
  if (el.type === "date") return "date";
  if (v.tooLong) return "too_long";
  if (el.type === "number") return "number";
  return "invalid";
}

/**
 * A form that never shows the browser's own validation bubble ("Please fill out this field." in English on an
 * Arabic page). It checks the same rules itself and shows «الحقل»: what is wrong, in the page's language,
 * marks the field and moves focus to it. The server checks everything again.
 */
export function AppForm({ action, className, children, msgs, testId, past }: {
  action: (f: FormData) => void | Promise<void>; className?: string; children: ReactNode; msgs: FormMessages; testId?: string;
  past?: PastCheck;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pastAsk, setPastAsk] = useState(false);
  const pastOk = useRef(false);
  const ref = useRef<HTMLFormElement>(null);
  const resubmit = (today?: string) => {
    const f = ref.current;
    if (!f || !past) return;
    if (today) (f.elements.namedItem(past.field) as HTMLInputElement).value = today;
    pastOk.current = true;
    setPastAsk(false);
    f.requestSubmit();
  };
  return (
    <form ref={ref} action={action} className={className} noValidate data-testid={testId}
      onInput={(e) => { (e.target as Element).removeAttribute("aria-invalid"); setError(null); setPastAsk(false); }}
      onSubmit={(e) => {
        for (const el of Array.from(e.currentTarget.elements) as Field[]) {
          if (!("validity" in el) || !el.name || el.type === "hidden" || el.disabled) continue;
          const problem = problemOf(el);
          if (!problem) continue;
          e.preventDefault();
          el.setAttribute("aria-invalid", "true");
          const name = msgs.fieldNames[el.name] ?? el.labels?.[0]?.firstChild?.textContent?.trim() ?? msgs.fieldNames.form;
          setError(msgs.fieldError.replace("{field}", name).replace("{problem}", msgs.problems[problem] ?? msgs.problems.invalid));
          el.focus();
          return;
        }
        const due = past ? (e.currentTarget.elements.namedItem(past.field) as HTMLInputElement | null)?.value : "";
        if (past && due && due < past.today && !pastOk.current) { e.preventDefault(); setPastAsk(true); return; }
        pastOk.current = false;
      }}>
      {error && <p className="field-error" role="alert" data-testid="form-error">{error}</p>}
      {pastAsk && past && (
        <div className="field-error warn" role="alertdialog" aria-label={past.text} data-testid="past-date">
          <span>{past.text}</span>
          <button type="button" className="btn small" onClick={() => resubmit(past.today)}>{past.useToday}</button>
          <button type="button" className="btn ghost small" onClick={() => resubmit()}>{past.keep}</button>
        </div>
      )}
      {children}
    </form>
  );
}
