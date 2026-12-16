import { ConfirmButton } from "@/components/confirm-button";
import { cairoToday } from "@/lib/domain/dates";
import { stageMoves, taskActions, type Stage, type TaskStatus } from "@/lib/domain/work";
import type { Dict } from "@/lib/i18n";
import { moveStage, taskAction, updateOpportunity } from "@/app/(app)/work/actions";

export type TaskRow = {
  id: string; title: string; due_on: string | null; status: TaskStatus; version: number;
  assignee_id: string; creator_id: string; opportunity_id: string | null;
};
export type OppRow = {
  id: string; description: string; quantity: number | null; value: number | null; currency: string | null;
  stage: Stage; version: number; owner_id: string; next_action: string | null; next_action_date: string | null;
  no_next_reason: string | null; updated_at: string;
  account: { name: string } | null; product: { name: string } | null;
};
export type Viewer = { userId: string; role: "employee" | "manager" | "admin"; department: string | null };
export type People = Map<string, { name: string; department: string | null }>;

export const TASK_COLS = "id, title, due_on, status, version, assignee_id, creator_id, opportunity_id";
export const OPP_COLS = "id, description, quantity, value, currency, stage, version, owner_id, next_action, next_action_date, " +
  "no_next_reason, updated_at, account:accounts(name), product:products(name)";

/** Mirrors private.can_manage: self, admin, or a manager of the same (non-empty) department. */
export function canManage(v: Viewer, person: string, people: People): boolean {
  if (person === v.userId || v.role === "admin") return true;
  return v.role === "manager" && !!v.department && people.get(person)?.department === v.department;
}

export const fmtDay = (iso: string, d: Dict) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString(d.dateLocale, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
export const fmtMoney = (v: number, c: string, d: Dict) => `${Number(v).toLocaleString(d.dateLocale, { maximumFractionDigits: 2 })} ${c}`;

export function TaskItem({ t, d, v, people, back = "/work" }: { t: TaskRow; d: Dict; v: Viewer; people: People; back?: string }) {
  const today = cairoToday();
  const viewer = { isAssignee: t.assignee_id === v.userId, isCreator: t.creator_id === v.userId, canManage: canManage(v, t.assignee_id, people) };
  const actions = taskActions(t.status, viewer);
  const overdue = !!t.due_on && t.due_on < today;
  const hidden = (
    <>
      <input type="hidden" name="id" value={t.id} />
      <input type="hidden" name="version" value={t.version} />
      <input type="hidden" name="back" value={back} />
    </>
  );
  return (
    <li className="task" data-testid="task">
      <span className="title">{t.title}</span>
      <span className="badges">
        <span className={`badge ${overdue ? "overdue" : ""}`}>{t.due_on ? fmtDay(t.due_on, d) : d.w.noDue}</span>
        <span className="badge">{d.w.taskStatus[t.status]}</span>
        {t.assignee_id !== v.userId && <span className="badge">{people.get(t.assignee_id)?.name ?? "—"}</span>}
        {t.creator_id !== t.assignee_id && t.assignee_id === v.userId && (
          <span className="badge">{d.w.assignedBy} {people.get(t.creator_id)?.name ?? "—"}</span>
        )}
      </span>
      <div className="actions">
        {actions.filter((a) => a === "acknowledge" || a === "start").map((a) => (
          <form key={a} action={taskAction}>{hidden}<button className="btn small" name="action" value={a}>{d.w.taskActions[a]}</button></form>
        ))}
        {actions.includes("complete") && (
          <form action={taskAction} className="inline-form">
            {hidden}
            <input className="input" name="note" maxLength={1000} placeholder={d.w.completeNote} aria-label={d.w.completeNote} dir="auto" />
            <button className="btn small" name="action" value="complete">{d.w.taskActions.complete}</button>
          </form>
        )}
        {(viewer.isAssignee || viewer.isCreator) && (
          <details>
            <summary>{d.w.taskActions.reschedule}</summary>
            <form action={taskAction} className="inline-form">
              {hidden}
              <input className="input" type="date" name="due" defaultValue={t.due_on ?? ""} aria-label={d.w.due} />
              <button className="btn small ghost" name="action" value="reschedule">{d.w.save}</button>
            </form>
          </details>
        )}
        {actions.includes("cancel") && (
          <form action={taskAction}>
            {hidden}
            <ConfirmButton label={d.w.taskActions.cancel} confirmText={d.w.confirmCancel} name="action" value="cancel" />
          </form>
        )}
      </div>
    </li>
  );
}

export function OppItem({ o, d, v, people, back = "/work", showUpdated = false }: {
  o: OppRow; d: Dict; v: Viewer; people: People; back?: string; showUpdated?: boolean;
}) {
  const editable = canManage(v, o.owner_id, people) && o.stage !== "won" && o.stage !== "lost";
  const hidden = (
    <>
      <input type="hidden" name="id" value={o.id} />
      <input type="hidden" name="version" value={o.version} />
      <input type="hidden" name="back" value={back} />
    </>
  );
  return (
    <li className="opp" data-testid="opp">
      <span className="title">{o.account?.name ?? "—"} · {o.description}</span>
      <span className="badges">
        <span className={`badge ${o.stage}`}>{d.w.stage[o.stage]}</span>
        {o.product && <span className="badge">{o.product.name}</span>}
        {o.quantity != null && <span className="badge">{d.w.quantity} {o.quantity}</span>}
        <span className="badge">{o.value != null && o.currency ? fmtMoney(o.value, o.currency, d) : d.w.unknownValue}</span>
        {o.owner_id !== v.userId && <span className="badge">{people.get(o.owner_id)?.name ?? "—"}</span>}
      </span>
      {(o.next_action || o.no_next_reason) && (
        <span className="muted">
          {o.next_action ? `${d.w.nextAction}: ${o.next_action}${o.next_action_date ? ` · ${fmtDay(o.next_action_date, d)}` : ""}` : o.no_next_reason}
        </span>
      )}
      {showUpdated && <span className="muted">{d.w.lastUpdate}: {fmtDay(o.updated_at.slice(0, 10), d)}</span>}
      {editable && (
        <div className="actions">
          <details>
            <summary>{d.w.moveTo}…</summary>
            <form action={moveStage} className="stack">
              {hidden}
              <select className="input" name="stage" aria-label={d.w.moveTo} defaultValue="">
                <option value="" disabled>{d.w.moveTo}…</option>
                {stageMoves(o.stage).map((m) => <option key={m.to} value={m.to}>{d.w.stage[m.to]}</option>)}
              </select>
              <input className="input" name="reason" maxLength={500} placeholder={d.w.reason} aria-label={d.w.reason} dir="auto" />
              <input className="input" name="outcome" maxLength={500} placeholder={d.w.outcome} aria-label={d.w.outcome} dir="auto" />
              <ConfirmButton className="btn small" label={d.w.move} confirmText={d.w.confirmClose}
                onlyIf={{ field: "stage", values: ["won", "lost"] }} />
            </form>
          </details>
          <details>
            <summary>{d.w.edit}</summary>
            <form action={updateOpportunity} className="form-grid">
              {hidden}
              <label>{d.w.description}<input className="input" name="description" required maxLength={1000} defaultValue={o.description} dir="auto" /></label>
              <label>{d.w.quantity}<input className="input" name="quantity" type="number" min={1} defaultValue={o.quantity ?? ""} /></label>
              <label>{d.w.value}<input className="input" name="value" type="number" min={0} step="0.01" defaultValue={o.value ?? ""} /></label>
              <label>{d.w.currency}
                <select className="input" name="currency" defaultValue={o.currency ?? ""}>
                  <option value="">{d.w.none}</option><option>EGP</option><option>USD</option><option>EUR</option>
                </select>
              </label>
              <label>{d.w.nextAction}<input className="input" name="nextAction" maxLength={300} defaultValue={o.next_action ?? ""} dir="auto" /></label>
              <label>{d.w.nextDate}<input className="input" name="nextDate" type="date" defaultValue={o.next_action_date ?? ""} /></label>
              <label>{d.w.noNextReason}<input className="input" name="noNextReason" maxLength={300} defaultValue={o.no_next_reason ?? ""} dir="auto" /></label>
              <button className="btn small">{d.w.save}</button>
            </form>
          </details>
        </div>
      )}
    </li>
  );
}

export function Flash({ d, sp }: { d: Dict; sp: Record<string, string | string[] | undefined> }) {
  const ok = typeof sp.ok === "string" ? sp.ok : undefined;
  const err = typeof sp.error === "string" ? sp.error : undefined;
  if (err) return <p className="flash error" role="alert">{d.w.errors[err as keyof Dict["w"]["errors"]] ?? d.w.errors.failed}</p>;
  if (ok === "created" || ok === "duplicate" || ok === "updated") return <p className="flash" role="status">{d.w[ok]}</p>;
  return null;
}
