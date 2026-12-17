import { randomUUID } from "node:crypto";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cairoToday } from "@/lib/domain/dates";
import { LANG_COOKIE, parseLang, t, type Dict } from "@/lib/i18n";
import { currentMember, supabaseServer } from "@/lib/supabase/server";
import { IconPlus } from "@/components/icons";
import {
  Flash, OPP_COLS, OppItem, TASK_COLS, TaskItem, canManage, type OppRow, type People, type TaskRow, type Viewer,
} from "@/components/work";
import { createOpportunity, createTask } from "./actions";

const fill = (s: string, n: number) => s.replace("{n}", String(n));

export default async function WorkPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const member = await currentMember();
  if (!member) redirect("/login");
  const lang = parseLang((await cookies()).get(LANG_COOKIE)?.value);
  const d = t(lang);
  const sp = await searchParams;
  const tab = sp.tab === "opps" ? "opps" : "tasks";
  const sb = await supabaseServer();
  const today = cairoToday();

  const [tasksQ, oppsQ, peopleQ, accountsQ, productsQ] = await Promise.all([
    sb.from("tasks").select(TASK_COLS).eq("assignee_id", member.userId).in("status", ["pending_ack", "open", "in_progress"])
      .order("due_on", { ascending: true, nullsFirst: false }).limit(200),
    sb.from("opportunities").select(OPP_COLS).eq("owner_id", member.userId).not("stage", "in", "(won,lost)")
      .order("updated_at", { ascending: false }).limit(100),
    sb.from("memberships").select("user_id, display_name, department, active").order("display_name"),
    tab === "opps" ? sb.from("accounts").select("id, name").order("name").limit(500) : Promise.resolve({ data: [] }),
    tab === "opps" ? sb.from("products").select("id, name").eq("active", true).order("name").limit(500) : Promise.resolve({ data: [] }),
  ]);
  const tasks = (tasksQ.data ?? []) as TaskRow[];
  const opps = (oppsQ.data ?? []) as unknown as OppRow[];
  const people: People = new Map((peopleQ.data ?? []).map((p) => [p.user_id, { name: p.display_name, department: p.department }]));
  const me = (peopleQ.data ?? []).find((p) => p.user_id === member.userId);
  const v: Viewer = { userId: member.userId, role: member.role, department: me?.department ?? null };
  const assignable = member.role === "employee" ? [] :
    (peopleQ.data ?? []).filter((p) => p.active && p.user_id !== member.userId && canManage(v, p.user_id, people));

  const pending = tasks.filter((x) => x.status === "pending_ack");
  const active = tasks.filter((x) => x.status !== "pending_ack");
  const groups: { label: string; tone: string; list: TaskRow[] }[] = [
    { label: d.w.pendingAck, tone: "today", list: pending },
    { label: d.w.overdue, tone: "overdue", list: active.filter((x) => x.due_on && x.due_on < today) },
    { label: d.w.today, tone: "today", list: active.filter((x) => x.due_on === today) },
    { label: d.w.upcoming, tone: "", list: active.filter((x) => x.due_on && x.due_on > today) },
    { label: d.w.unscheduled, tone: "", list: active.filter((x) => !x.due_on) },
  ];
  const overdue = groups[1].list.length;
  const dueToday = groups[2].list.length;
  const lead = tab === "opps" ? fill(d.ui.oppsLead, opps.length)
    : overdue ? fill(d.ui.overdueLead, overdue) : dueToday ? fill(d.ui.todayLead, dueToday) : d.ui.allClear;

  return (
    <main className="page">
      <div className="page-inner">
        <header className="page-head">
          <div className="grow">
            <h1>{d.w.title}</h1>
            <p>{lead}</p>
          </div>
          <nav className="tabs" aria-label={d.w.title}>
            <Link href="/work" aria-current={tab === "tasks" ? "page" : undefined}>{d.ui.tabTasks} <span className="count">{tasks.length}</span></Link>
            <Link href="/work?tab=opps" aria-current={tab === "opps" ? "page" : undefined}>{d.ui.tabOpps} <span className="count">{opps.length}</span></Link>
          </nav>
        </header>
        <Flash d={d} sp={sp} />

        {tab === "tasks" ? (
          <section className="sheet" id="tasks">
            {tasks.length === 0 && <div className="empty-state"><p>{d.ui.emptyTasks}</p></div>}
            {groups.filter((g) => g.list.length).map((g) => (
              <div key={g.label}>
                <h3 className={`group-label ${g.tone}`}>{g.label} <span className="count">{g.list.length}</span></h3>
                <ul className="list">{g.list.map((x) => <TaskItem key={x.id} t={x} d={d} v={v} people={people} />)}</ul>
              </div>
            ))}
            <AddTask d={d} assignable={assignable} />
          </section>
        ) : (
          <section className="sheet" id="opps">
            {opps.length === 0 ? <div className="empty-state"><p>{d.ui.emptyOpps}</p></div> : (
              <ul className="list">{opps.map((o) => <OppItem key={o.id} o={o} d={d} v={v} people={people} back="/work?tab=opps" />)}</ul>
            )}
            <AddOpp d={d} accounts={accountsQ.data ?? []} products={productsQ.data ?? []} />
          </section>
        )}
      </div>
    </main>
  );
}

function AddTask({ d, assignable }: { d: Dict; assignable: { user_id: string; display_name: string }[] }) {
  return (
    <details className="add" style={{ marginTop: 16 }}>
      <summary className="btn ghost"><IconPlus />{d.ui.newTask}</summary>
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
        <div><button className="btn">{d.w.create}</button></div>
      </form>
    </details>
  );
}

function AddOpp({ d, accounts, products }: { d: Dict; accounts: { id: string; name: string }[]; products: { id: string; name: string }[] }) {
  return (
    <details className="add" style={{ marginTop: 16 }}>
      <summary className="btn ghost"><IconPlus />{d.ui.newOpp}</summary>
      <form action={createOpportunity} className="form-grid">
        <input type="hidden" name="key" value={randomUUID()} />
        <label>{d.w.account}
          <select className="input" name="account" defaultValue="">
            <option value="">{d.w.none}</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        <label>{d.w.newAccount}<input className="input" name="newAccount" maxLength={200} dir="auto" /></label>
        <label>{d.w.description}<input className="input" name="description" required maxLength={1000} dir="auto" /></label>
        <label>{d.w.product}
          <select className="input" name="product" defaultValue="">
            <option value="">{d.w.none}</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label>{d.w.quantity}<input className="input" name="quantity" type="number" min={1} /></label>
        <label>{d.w.value}<input className="input" name="value" type="number" min={0} step="0.01" /></label>
        <label>{d.w.currency}
          <select className="input" name="currency" defaultValue="">
            <option value="">{d.w.none}</option><option>EGP</option><option>USD</option><option>EUR</option>
          </select>
        </label>
        <label>{d.w.followUp}<input className="input" name="followUp" maxLength={300} dir="auto" /></label>
        <label>{d.w.nextDate}<input className="input" name="followDue" type="date" /></label>
        <div><button className="btn">{d.w.create}</button></div>
      </form>
    </details>
  );
}
