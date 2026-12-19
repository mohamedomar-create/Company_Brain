"use client";
import { useActionState, useState } from "react";
import { noteTitle } from "@/lib/domain/chat";
import type { Dict } from "@/lib/i18n";
import { correctKnowledge } from "./actions";

/** A correction edits the text (the fact). The title follows the text; before and after sit side by side. */
export function CorrectForm({ d, id, content, policy }: { d: Dict; id: string; content: string; policy: boolean }) {
  const [state, action, pending] = useActionState(correctKnowledge, null);
  const [text, setText] = useState(content);
  const changed = text.trim() !== content.trim() && text.trim().length > 0;
  return (
    <form action={action} className="stack" noValidate>
      <input type="hidden" name="id" value={id} />
      <div className="compare">
        <div className="compare-side">
          <span className="compare-label">{d.kBefore}</span>
          <p className="content before" dir="auto" data-testid="correct-before">{content}</p>
        </div>
        <label className="compare-side">
          <span className="compare-label">{d.kAfter}</span>
          <textarea className="input" name="content" value={text} onChange={(e) => setText(e.target.value)}
            maxLength={4000} rows={5} dir="auto" aria-describedby="correct-hint" />
        </label>
      </div>
      {changed && <p className="muted" dir="auto"><b>{d.kNewTitle}:</b> {noteTitle(text.trim())}</p>}
      <button className="btn" disabled={pending || !changed}>{d.kSaveCorrection}</button>
      <p className="muted" id="correct-hint">{policy ? d.kPolicyChangeHint : d.kCorrectHint}</p>
      {state?.unchanged && <p role="status">{d.kNoChange}</p>}
      {state && !state.ok && <p className="error" role="alert">{d.kErrors[state.error ?? "failed"]}</p>}
    </form>
  );
}
