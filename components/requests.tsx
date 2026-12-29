import { randomUUID } from "node:crypto";
import { AppForm } from "@/components/app-form";
import { IconPlus } from "@/components/icons";
import { cairoToday } from "@/lib/domain/dates";
import { requestActions, type RequestKind, type RequestStatus } from "@/lib/domain/work";
import { formMsgs, pastCheck, type Dict } from "@/lib/i18n";
import { localDigits } from "@/lib/format";
import { createRequest, requestAction } from "@/app/(app)/work/actions";
import { Flash, fmtDay, fmtMoney, type People } from "@/components/work";

export type RequestRow = {
  id: string; kind: RequestKind; title: string; status: RequestStatus; version: number;
  amount: number | null; currency: string | null; promised_on: string | null;
  creator_id: string; owner_id: string | null; close_note: string | null;
  account: { name: string } | null;
};
export const REQUEST_COLS = "id, kind, title, status, version, amount, currency, promised_on, creator_id, owner_id, close_note, account:accounts(name)";
const BACK = "/work?tab=requests";

/** One request: what it is, for whom, its state, and the buttons this viewer may use. */
export function RequestItem({ r, d, me, isAdmin, people, assignable }: {
  r: RequestRow; d: Dict; me: string; isAdmin: boolean; people: People; assignable: { user_id: string; display_name: string }[];
}) {
  const rq = d.rq;
  const actions = requestActions(r.status, { isOwner: r.owner_id === me, isAdmin });
  const today = cairoToday();
  const late = r.kind === "collection" && r.promised_on && r.promised_on < today && !["completed", "rejected"].includes(r.status);
  const hidden = (
    <>
      <input type="hidden" name="id" value={r.id} />
      <input type="hidden" name="version" value={r.version} />
    </>
  );
  const tone = r.status === "submitted" ? "attention" : r.status === "completed" ? "verified" : r.status === "rejected" ? "archived" : "nile";
  return (
    <li className="item" id={`req-${r.id}`} data-testid="request">
      <span className="lead" aria-hidden>•</span>
      <span className="title" dir="auto">{localDigits(r.title, d.lang)}</span>
      <span className="meta">
        <span className="badge">{rq.kind[r.kind]}</span>
        <span className={`badge ${tone}`} data-testid="request-status">{rq.status[r.status]}</span>
        {r.account && <bdi dir="auto">{r.account.name}</bdi>}
        {r.amount != null && r.currency && <span>{fmtMoney(r.amount, r.currency, d)}</span>}
        {r.promised_on && <span className={`badge ${late ? "overdue" : ""}`}>{fmtDay(r.promised_on, d)}</span>}
        {r.creator_id !== me && <span>{rq.from.replace("{name}", people.get(r.creator_id)?.name ?? "—")}</span>}
        <span>{rq.owner}: {r.owner_id ? people.get(r.owner_id)?.name ?? "—" : rq.noOwner}</span>
      </span>
      {r.kind === "collection" && <span className="muted small-print">{rq.promiseHint}</span>}
      {r.close_note && <span className="muted small-print" dir="auto">{r.close_note}</span>}
      {actions.length > 0 && (
        <div className="row-actions">
          {actions.includes("start") && (
            <form action={requestAction}>{hidden}<button className="btn small" name="action" value="start">{rq.actions.start}</button></form>
          )}
          {actions.includes("complete") && (
            <form action={requestAction}>{hidden}<button className="btn small" name="action" value="complete" data-testid="req-complete">{rq.actions.complete}</button></form>
          )}
          <details className="more">
            <summary>{d.ui.more}</summary>
            <div className="more-body">
              {actions.includes("assign") && assignable.length > 0 && (
                <AppForm action={requestAction} className="inline-form" msgs={formMsgs(d)} testId="req-assign">
                  {hidden}
                  <input type="hidden" name="action" value="assign" />
                  <label>{rq.assignTo}
                    <select className="input" name="owner" required defaultValue={r.owner_id ?? ""}>
                      <option value="" disabled>{d.w.none}</option>
                      {assignable.map((p) => <option key={p.user_id} value={p.user_id}>{p.display_name}</option>)}
                    </select>
                  </label>
                  <button className="btn small">{rq.actions.assign}</button>
                </AppForm>
              )}
              {actions.includes("reject") && (
                <AppForm action={requestAction} className="inline-form" msgs={formMsgs(d)}>
                  {hidden}
                  <input type="hidden" name="action" value="reject" />
                  <label>{rq.rejectReason}<input className="input" name="note" required maxLength={500} dir="auto" /></label>
                  <button className="btn ghost small">{rq.actions.reject}</button>
                </AppForm>
              )}
            </div>
          </details>
        </div>
      )}
    </li>
  );
}

export function AddRequest({ d, accounts }: { d: Dict; accounts: { id: string; name: string }[] }) {
  const rq = d.rq;
  return (
    <details className="add mt">
      <summary className="btn ghost"><IconPlus />{rq.newRequest}</summary>
      <AppForm action={createRequest} className="form-grid" msgs={formMsgs(d)} past={pastCheck(d, "promised", cairoToday())} testId="new-request">
        <input type="hidden" name="key" value={randomUUID()} />
        <label>{d.w.fieldNames.kind}
          <select className="input" name="kind" defaultValue="order">
            {(["order", "service", "collection", "idea"] as const).map((k) => <option key={k} value={k}>{rq.kind[k]}</option>)}
          </select>
        </label>
        <label>{rq.account}
          <select className="input" name="account" defaultValue="">
            <option value="">{d.w.none}</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        <label>{rq.description}<input className="input" name="title" required maxLength={500} dir="auto" /></label>
        <label>{rq.amount}<input className="input" name="value" type="number" min={0} step="0.01" /></label>
        <label>{d.w.currency}
          <select className="input" name="currency" defaultValue="EGP"><option>EGP</option><option>USD</option><option>EUR</option></select>
        </label>
        <label>{rq.promised}<input className="input" name="promised" type="date" dir="ltr" /></label>
        <p className="muted small-print">{rq.promiseHint}</p>
        <div><button className="btn">{rq.create}</button></div>
      </AppForm>
    </details>
  );
}

export function RequestFlash({ d, sp }: { d: Dict; sp: Record<string, string | string[] | undefined> }) {
  const ok = typeof sp.ok === "string" && sp.ok.startsWith("req_") ? sp.ok.slice(4) : undefined;
  const err = typeof sp.error === "string" ? sp.error : undefined;
  if (err && err in d.rq.errors) return <p className="flash error" role="alert">{d.rq.errors[err as keyof Dict["rq"]["errors"]]}</p>;
  if (ok && ok in d.rq.flash) return <p className="flash" role="status" data-testid="req-flash">{d.rq.flash[ok as keyof Dict["rq"]["flash"]]}</p>;
  return <Flash d={d} sp={sp} back={BACK} />;
}
