import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cairoToday } from "@/lib/domain/dates";
import { LANG_COOKIE, parseLang, t } from "@/lib/i18n";
import { currentMember, supabaseServer } from "@/lib/supabase/server";
import {
  Flash, OPP_COLS, OppItem, TASK_COLS, TaskItem, canManage, type OppRow, type People, type TaskRow, type Viewer,
} from "@/components/work";
import { createOpportunity, createTask } from "./actions";

export default async function WorkPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const member = await currentMember();
  if (!member) redirect("/login");
  const lang = parseLang((await cookies()).get(LANG_COOKIE)?.value);
  const d = t(lang);
  const sp = await searchParams;
  const sb = await supabaseServer();
  const today = cairoToday();

  const [tasksQ, oppsQ, peopleQ, accountsQ, productsQ] = await Promise.all([
    sb.from("tasks").select(TASK_COLS).eq("assignee_id", member.userId).in("status", ["pending_ack", "open", "in_progress"])
      .order("due_on", { ascending: true, nullsFirst: false }).limit(200),
    sb.from("opportunities").select(OPP_COLS).eq("owner_id", member.userId).not("stage", "in", "(won,lost)")
      .order("updated_at", { ascending: false }).limit(100),
    sb.from("memberships").select("user_id, display_name, department, active").order("display_name"),
    sb.from("accounts").select("id, name").order("name").limit(500),
    sb.from("products").select("id, name").eq("active", true).order("name").limit(500),
  ]);
  const tasks = (tasksQ.data ?? []) as TaskRow[];
  const opps = (oppsQ.data ?? []) as unknown as OppRow[];
  const people: People = new Map((peopleQ.data ?? []).map((p) => [p.user_id, { name: p.display_name, department: p.department }]));
  const me = (peopleQ.data ?? []).find((p) => p.user_id === member.userId);
  const v: Viewer = { userId: member.userId, role: member.role, department: me?.department ?? null };
  const assignable = member.role === "employee" ? [] :
    (peopleQ.data ?? []).filter((p) => p.active && p.user_id !== member.userId && canManage(v, p.user_id, people));

  const groups: [string, TaskRow[]][] = [
    [d.w.pendingAck, tasks.filter((x) => x.status === "pending_ack")],
    [d.w.overdue, tasks.filter((x) => x.status !== "pending_ack" && x.due_on && x.due_on < today)],
    [d.w.today, tasks.filter((x) => x.status !== "pending_ack" && x.due_on === today)],
    [d.w.upcoming, tasks.filter((x) => x.status !== "pending_ack" && x.due_on && x.due_on > today)],
    [d.w.unscheduled, tasks.filter((x) => x.status !== "pending_ack" && !x.due_on)],
  ];

  return (
    <main className="page">
      <h1>{d.w.title}</h1>
      <Flash d={d} sp={sp} />

      <section className="panel" id="tasks">
        <h2>{d.w.tasks} ({tasks.length})</h2>
        {tasks.length === 0 && <p className="muted">{d.w.noTasks}</p>}
        {groups.filter(([, list]) => list.length).map(([label, list]) => (
          <div key={label}>
            <h3>{label} ({list.length})</h3>
            <ul className="rows">{list.map((x) => <TaskItem key={x.id} t={x} d={d} v={v} people={people} />)}</ul>
          </div>
        ))}
        <details>
          <summary>+ {d.w.newTask}</summary>
          <form action={createTask} className="form-grid">
            <input type="hidden" name="key" value={randomUUID()} />
            <label>{d.w.taskTitle}<input className="input" name="title" required maxLength={300} dir="auto" /></label>
            <label>{d.w.due}<input className="input" type="date" name="due" /></label>
            {assignable.length > 0 ? (
              <label>{d.w.assignee}
                <select className="input" name="assignee" defaultValue="">
                  <option value="">{d.w.me}</option>
                  {assignable.map((p) => <option key={p.user_id} value={p.user_id}>{p.display_name}</option>)}
                </select>
              </label>
            ) : <input type="hidden" name="assignee" value="" />}
            <button className="btn">{d.w.create}</button>
          </form>
        </details>
      </section>

      <section className="panel" id="opps">
        <h2>{d.w.opps} ({opps.length})</h2>
        {opps.length === 0 ? <p className="muted">{d.w.noOpps}</p> : (
          <ul className="rows">{opps.map((o) => <OppItem key={o.id} o={o} d={d} v={v} people={people} />)}</ul>
        )}
        <details>
          <summary>+ {d.w.newOpp}</summary>
          <form action={createOpportunity} className="form-grid">
            <input type="hidden" name="key" value={randomUUID()} />
            <label>{d.w.account}
              <select className="input" name="account" defaultValue="">
                <option value="">{d.w.none}</option>
                {(accountsQ.data ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            <label>{d.w.newAccount}<input className="input" name="newAccount" maxLength={200} dir="auto" /></label>
            <label>{d.w.product}
              <select className="input" name="product" defaultValue="">
                <option value="">{d.w.none}</option>
                {(productsQ.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <label>{d.w.description}<input className="input" name="description" required maxLength={1000} dir="auto" /></label>
            <label>{d.w.quantity}<input className="input" name="quantity" type="number" min={1} /></label>
            <label>{d.w.value}<input className="input" name="value" type="number" min={0} step="0.01" /></label>
            <label>{d.w.currency}
              <select className="input" name="currency" defaultValue="">
                <option value="">{d.w.none}</option><option>EGP</option><option>USD</option><option>EUR</option>
              </select>
            </label>
            <label>{d.w.followUp}<input className="input" name="followUp" maxLength={300} dir="auto" /></label>
            <label>{d.w.nextDate}<input className="input" name="followDue" type="date" /></label>
            <button className="btn">{d.w.create}</button>
          </form>
        </details>
      </section>
    </main>
  );
}
