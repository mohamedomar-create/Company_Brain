"use client";
import { useActionState } from "react";
import type { Dict } from "@/lib/i18n";
import { correctKnowledge } from "./actions";

export function CorrectForm({ d, id, title, content }: { d: Dict; id: string; title: string; content: string }) {
  const [state, action, pending] = useActionState(correctKnowledge, null);
  return (
    <form action={action} className="stack">
      <input type="hidden" name="id" value={id} />
      <label className="field">{d.kTitleField}
        <input className="input" name="title" defaultValue={title} required maxLength={200} dir="auto" />
      </label>
      <label className="field">{d.kContentField}
        <textarea className="input" name="content" defaultValue={content} required maxLength={4000} rows={5} dir="auto" />
      </label>
      <button className="btn" disabled={pending}>{d.kSaveCorrection}</button>
      <p className="muted">{d.kCorrectHint}</p>
      {state?.unchanged && <p role="status">{d.kNoChange}</p>}
      {state && !state.ok && <p className="error" role="alert">{d.kErrors[state.error ?? "failed"]}</p>}
    </form>
  );
}
