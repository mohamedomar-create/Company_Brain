import { ConfirmButton } from "@/components/confirm-button";
import { IconCheck } from "@/components/icons";
import { addDays, cairoToday } from "@/lib/domain/dates";
import { SwipeRow } from "@/components/swipe-row";
import { stageMoves, taskActions, type Stage, type TaskStatus } from "@/lib/domain/work";
import { formMsgs, type Dict } from "@/lib/i18n";
import { createTask, moveStage, taskAction, updateOpportunity } from "@/app/(app)/work/actions";
import { pipeline } from "@/lib/work/pipeline";
import { fmtDate, fmtMoney as money, fmtNumber, localDigits } from "@/lib/format";
import { AppForm } from "@/components/app-form";
import { UndoToast } from "@/components/undo-toast";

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

/** Dates and money through the one shared formatter: one digit system per language (item 9). */
export const fmtDay = (iso: string, d: Dict) => fmtDate(iso, d.lang, { weekday: true });
export const fmtMoney = (v: number, c: string, d: Dict) => money(v, c, d.lang);

/** First letter of a name, skipping "مستشفى"/"hospital" and the Arabic article, so «مستشفى الحياة» shows «ح». */
export function initial(name: string) {
  const core = name.replace(/^(مستشف[ىي]|hospital|clinic|عيادة)\s+/iu, "").replace(/^ال(?=\S{2,})/u, "");
  return (core || name).slice(0, 1);
}

export function TaskItem({ t, d, v, people, back = "/work", opp }: {
  t: TaskRow; d: Dict; v: Viewer; people: People; back?: string; opp?: { id: string; label: string };
}) {
  const today = cairoToday();
  const viewer = { isAssignee: t.assignee_id === v.userId, isCreator: t.creator_id === v.userId, canManage: canManage(v, t.assignee_id, people) };
  const actions = taskActions(t.status, viewer);
  const due = t.due_on ? (t.due_on < today ? "overdue" : t.due_on === today ? "today" : "") : "";
  const hidden = (
    <>
      <input type="hidden" name="id" value={t.id} />
      <input type="hidden" name="version" value={t.version} />
      <input type="hidden" name="back" value={back} />
    </>
  );
  const canReschedule = viewer.isAssignee || viewer.isCreator;
  const hasMore = actions.includes("start") || actions.includes("complete") || actions.includes("cancel") || canReschedule;
  return (
    <SwipeRow id={t.id} className="item" testId="task"
      labels={{ done: actions.includes("complete") ? d.w.taskActions.complete : undefined, later: canReschedule ? d.w.tomorrow : undefined }}>
      {actions.includes("complete") ? (
        <form action={taskAction} className="tick-form" id={`done-${t.id}`}>
          {hidden}
          <button className="tick" name="action" value="complete" title={d.ui.markDone} aria-label={`${d.ui.markDone}: ${t.title}`}>
            <IconCheck />
          </button>
        </form>
      ) : <span className="lead" aria-hidden>•</span>}
      <span className="title" dir="auto">{localDigits(t.title, d.lang)}</span>
      <span className="meta">
        <span className={`badge ${due}`}>{t.due_on ? fmtDay(t.due_on, d) : d.w.noDue}</span>
        {t.status !== "open" && <span className={`badge ${t.status === "pending_ack" ? "attention" : "nile"}`}>{d.w.taskStatus[t.status]}</span>}
        {t.assignee_id !== v.userId && <span>{people.get(t.assignee_id)?.name ?? "—"}</span>}
        {t.creator_id !== t.assignee_id && t.assignee_id === v.userId && <span>{d.w.assignedBy} {people.get(t.creator_id)?.name ?? "—"}</span>}
        {opp && <a href={`/work?tab=opps#opp-${opp.id}`} data-testid="task-opp">💼 <bdi dir="auto">{localDigits(opp.label, d.lang)}</bdi></a>}
      </span>
      <div className="row-actions">
        {canReschedule && t.due_on !== addDays(today, 1) && (
          <form action={taskAction} id={`later-${t.id}`} className="quick-acts">
            {hidden}
            <input type="hidden" name="due" value={addDays(today, 1)} />
            <button className="btn quiet small" name="action" value="reschedule" data-testid="later">{d.w.tomorrow}</button>
          </form>
        )}
        {actions.includes("acknowledge") && (
          <form action={taskAction}>{hidden}<button className="btn small" name="action" value="acknowledge">{d.w.taskActions.acknowledge}</button></form>
        )}
        {hasMore && (
          <details className="more">
            <summary>{d.ui.more}</summary>
            <div className="more-body">
              {actions.includes("start") && (
                <form action={taskAction}>{hidden}<button className="btn ghost small" name="action" value="start">{d.w.taskActions.start}</button></form>
              )}
              {actions.includes("complete") && (
                <form action={taskAction} className="inline-form">
                  {hidden}
                  <input className="input" name="note" maxLength={1000} placeholder={d.w.completeNote} aria-label={d.w.completeNote} dir="auto" />
                  <button className="btn ghost small" name="action" value="complete">{d.w.taskActions.complete}</button>
                </form>
              )}
              {canReschedule && (
                <AppForm action={taskAction} className="inline-form" msgs={formMsgs(d)} testId="reschedule-form">
                  {hidden}
                  <input className="input" type="date" dir="ltr" name="due" required defaultValue={t.due_on ?? ""} aria-label={d.w.due} />
                  <button className="btn ghost small" name="action" value="reschedule">{d.w.taskActions.reschedule}</button>
                </AppForm>
              )}
              {actions.includes("cancel") && (
                <form action={taskAction}>
                  {hidden}
                  <ConfirmButton label={d.w.taskActions.cancel} confirmText={d.w.confirmCancel} name="action" value="cancel" cancelLabel={d.ui.confirmNo} />
                </form>
              )}
            </div>
          </details>
        )}
      </div>
    </SwipeRow>
  );
}

/** A task finished in the last 7 days, in the «خلصت» section (item 13): shown struck through, can be reopened. */
export function DoneItem({ t, d, back = "/work" }: { t: TaskRow; d: Dict; back?: string }) {
  return (
    <li className="item done" data-testid="done-task">
      <span className="lead" aria-hidden><IconCheck /></span>
      <span className="title" dir="auto">{localDigits(t.title, d.lang)}</span>
      <span className="meta">{t.due_on && <span className="badge">{fmtDay(t.due_on, d)}</span>}</span>
      <div className="row-actions">
        <form action={taskAction}>
          <input type="hidden" name="id" value={t.id} />
          <input type="hidden" name="version" value={t.version} />
          <input type="hidden" name="back" value={back} />
          <button className="btn ghost small" name="action" value="reopen">{d.w.reopen}</button>
        </form>
      </div>
    </li>
  );
}

export function OppItem({ o, d, v, people, back = "/work", showUpdated = false, tasks }: {
  o: OppRow; d: Dict; v: Viewer; people: People; back?: string; showUpdated?: boolean; tasks?: TaskRow[];
}) {
  const editable = canManage(v, o.owner_id, people) && o.stage !== "won" && o.stage !== "lost";
  const name = o.account?.name ?? "—";
  const hidden = (
    <>
      <input type="hidden" name="id" value={o.id} />
      <input type="hidden" name="version" value={o.version} />
      <input type="hidden" name="back" value={back} />
    </>
  );
  return (
    <li className="item" data-testid="opp" id={`opp-${o.id}`}>
      <span className="lead" aria-hidden>{initial(name)}</span>
      <span className="title">{name} <span className={`badge ${o.stage === "won" ? "won" : o.stage === "lost" ? "lost" : "nile"}`}>{d.w.stage[o.stage]}</span></span>
      <span className="meta">
        <span className="ink" dir="auto">{localDigits(o.description ?? "", d.lang)}</span>
        {o.quantity != null && <span>{d.w.quantity} {fmtNumber(o.quantity, d.lang)}</span>}
        <span>{o.value != null && o.currency ? fmtMoney(o.value, o.currency, d) : d.w.unknownValue}</span>
        {o.owner_id !== v.userId && <span>{people.get(o.owner_id)?.name ?? "—"}</span>}
      </span>
      <div className="row-actions">
        {(o.next_action || o.no_next_reason) && (
          <span className={`badge ${o.next_action_date && o.next_action_date < cairoToday() ? "overdue" : ""}`}>
            {o.next_action ? `${d.w.nextAction}: ${o.next_action}${o.next_action_date ? `${d.dateLocale.startsWith("ar") ? "، " : ", "}${fmtDay(o.next_action_date, d)}` : ""}` : o.no_next_reason}
          </span>
        )}
        {showUpdated && <span className="muted">{d.w.lastUpdate}: {fmtDay(o.updated_at.slice(0, 10), d)}</span>}
        {tasks && tasks.length > 0 && (
          <ul className="opp-tasks" data-testid="opp-tasks" aria-label={d.w.oppTasks}>
            {tasks.map((x) => (
              <li key={x.id}>✅ <bdi dir="auto">{localDigits(x.title, d.lang)}</bdi>
                {x.due_on && <span className="muted">{d.sep}{fmtDay(x.due_on, d)}</span>}</li>
            ))}
          </ul>
        )}
        {editable && (
          <details className="more">
            <summary>{d.ui.more}</summary>
            <div className="more-body">
              <AppForm action={moveStage} className="stack" msgs={formMsgs(d)}>
                {hidden}
                <label>{d.w.moveTo}
                  <select className="input" name="stage" defaultValue="" required>
                    <option value="" disabled>…</option>
                    {stageMoves(o.stage).map((m) => <option key={m.to} value={m.to}>{d.w.stage[m.to]}</option>)}
                  </select>
                </label>
                <label>{d.w.nextActionForMove}<input className="input" name="nextAction" maxLength={300} defaultValue={o.next_action ?? ""} dir="auto" /></label>
                <label>{d.w.nextDate}<input className="input" name="nextDate" type="date" dir="ltr" defaultValue={o.next_action_date ?? ""} /></label>
                <label>{d.w.outcome}<input className="input" name="outcome" maxLength={500} dir="auto" /></label>
                <label>{d.w.reason}<input className="input" name="reason" maxLength={500} dir="auto" /></label>
                <div><ConfirmButton className="btn small" label={d.w.move} confirmText={d.w.confirmClose}
                  onlyIf={{ field: "stage", values: ["won", "lost"] }} cancelLabel={d.ui.confirmNo} /></div>
              </AppForm>
              <AppForm action={createTask} className="inline-form" msgs={formMsgs(d)} testId="opp-task-form">
                <input type="hidden" name="key" value={crypto.randomUUID()} />
                <input type="hidden" name="opportunity" value={o.id} />
                <input type="hidden" name="assignee" value="" />
                <input type="hidden" name="back" value={back} />
                <input className="input" name="title" required maxLength={300} placeholder={d.w.addOppTask} aria-label={d.w.addOppTask} dir="auto" />
                <input className="input" type="date" dir="ltr" name="due" aria-label={d.w.due} />
                <button className="btn ghost small">{d.w.create}</button>
              </AppForm>
              <AppForm action={updateOpportunity} className="form-grid" msgs={formMsgs(d)}>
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
                <label>{d.w.nextDate}<input className="input" name="nextDate" type="date" dir="ltr" defaultValue={o.next_action_date ?? ""} /></label>
                <label>{d.w.noNextReason}<input className="input" name="noNextReason" maxLength={300} defaultValue={o.no_next_reason ?? ""} dir="auto" /></label>
                <div><button className="btn ghost small">{d.w.save}</button></div>
              </AppForm>
            </div>
          </details>
        )}
      </div>
    </li>
  );
}

/** "«الميعاد»: التاريخ مش مفهوم…" — the field by its on-screen name, then what is wrong with it. */
export function fieldMessage(d: Dict, field: unknown, problem: unknown): string {
  const f = typeof field === "string" ? field : "form";
  const p = typeof problem === "string" ? problem : "invalid";
  return d.w.fieldError.replace("{field}", d.w.fieldNames[f] ?? d.w.fieldNames.form).replace("{problem}", d.w.problems[p] ?? d.w.problems.invalid);
}

export function Flash({ d, sp, back = "/work" }: { d: Dict; sp: Record<string, string | string[] | undefined>; back?: string }) {
  const ok = typeof sp.ok === "string" ? sp.ok : undefined;
  const err = typeof sp.error === "string" ? sp.error : undefined;
  if (err === "field") return <p className="flash error" role="alert" data-testid="field-error">{fieldMessage(d, sp.field, sp.problem)}</p>;
  if (err) return <p className="flash error" role="alert">{d.w.errors[err as keyof Dict["w"]["errors"]] ?? d.w.errors.failed}</p>;
  const undo = typeof sp.undo === "string" ? sp.undo : undefined;
  if (ok === "done" && undo && /^[0-9a-f-]{36}$/.test(undo)) {
    return <UndoToast message={d.w.doneToast} undoLabel={d.w.undo} action={taskAction}
      fields={{ id: undo, version: String(Number(sp.uv) || 0), back, action: "reopen" }} />;
  }
  if (ok === "created" || ok === "duplicate" || ok === "updated" || ok === "reopened") return <p className="flash" role="status">{d.w[ok]}</p>;
  return null;
}


/** Item 22: new → quoted → won/lost at a glance, with the value of each column and each deal's next step. */
export function PipelineBoard({ d, opps }: { d: Dict; opps: OppRow[] }) {
  const b = d.w.board;
  return (
    <section className="board" aria-label={b.title} data-testid="pipeline">
      {pipeline(opps).map((c) => (
        <div key={c.bucket} className={`board-col ${c.bucket}`} data-testid={`col-${c.bucket}`}>
          <h3>{b[c.bucket]} <span className="count">{fmtNumber(c.items.length, d.lang)}</span></h3>
          <p className="board-total">
            {Object.entries(c.totals).map(([cur, v]) => fmtMoney(v, cur, d)).join(d.sep) || (c.items.length ? "" : b.empty)}
            {c.unpriced > 0 && <span className="muted">{Object.keys(c.totals).length ? d.sep : ""}{b.unpriced.replace("{n}", fmtNumber(c.unpriced, d.lang))}</span>}
          </p>
          <ul>
            {c.items.map((o) => (
              <li key={o.id}>
                <a href={`#opp-${o.id}`}><b>{o.account?.name ?? "—"}</b></a>
                <span dir="auto">{localDigits(o.description, d.lang)}</span>
                {o.value != null && o.currency && <span>{fmtMoney(o.value, o.currency, d)}</span>}
                {o.next_action && <span className="muted">{b.next}: <bdi dir="auto">{localDigits(o.next_action, d.lang)}</bdi>
                  {o.next_action_date && <>{d.sep}{fmtDay(o.next_action_date, d)}</>}</span>}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
