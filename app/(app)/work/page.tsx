import { randomUUID } from "node:crypto";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { addDays, cairoToday } from "@/lib/domain/dates";
import { LANG_COOKIE, formMsgs, parseLang, pastCheck, t, type Dict } from "@/lib/i18n";
import { AppForm } from "@/components/app-form";
import { currentMember, supabaseServer } from "@/lib/supabase/server";
import { IconPlus } from "@/components/icons";
import {
  DoneItem, Flash, OPP_COLS, OppItem, PipelineBoard, TASK_COLS, TaskItem, canManage, type OppRow, type People, type TaskRow, type Viewer,
} from "@/components/work";
import { createOpportunity, createTask } from "./actions";
import { AddRequest, REQUEST_COLS, RequestFlash, RequestItem, type RequestRow } from "@/components/requests";
import { fmtNumber } from "@/lib/format";



export default async function WorkPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const member = await currentMember();
  if (!member) redirect("/login");
  const lang = parseLang((await cookies()).get(LANG_COOKIE)?.value);
  const d = t(lang);
  const sp = await searchParams;
  const tab = sp.tab === "opps" ? "opps" : sp.tab === "requests" ? "requests" : "tasks";
  const sb = await supabaseServer();
  const today = cairoToday();

  const weekAgo = `${addDays(today, -7)}T00:00:00Z`;
  const closedSince = `${addDays(today, -90)}T00:00:00Z`;
  const [tasksQ, oppsQ, peopleQ, accountsQ, productsQ, doneQ, closedQ] = await Promise.all([
    sb.from("tasks").select(TASK_COLS).eq("assignee_id", member.userId).in("status", ["pending_ack", "open", "in_progress"])
      .order("due_on", { ascending: true, nullsFirst: false }).limit(200),
    sb.from("opportunities").select(OPP_COLS).eq("owner_id", member.userId).not("stage", "in", "(won,lost)")
      .order("updated_at", { ascending: false }).limit(100),
    sb.from("memberships").select("user_id, display_name, department, active").order("display_name"),
    tab !== "tasks" ? sb.from("accounts").select("id, name").eq("active", true).order("name").limit(500) : Promise.resolve({ data: [] }),
    tab === "opps" ? sb.from("products").select("id, name").eq("active", true).order("name").limit(500) : Promise.resolve({ data: [] }),
    // «خلصت»: what I finished this week (item 13).
    sb.from("tasks").select(TASK_COLS).eq("assignee_id", member.userId).eq("status", "done").gte("done_at", weekAgo)
      .order("done_at", { ascending: false }).limit(20),
    // Item 22: the board also shows what I won or lost in the last 90 days.
    tab === "opps"
      ? sb.from("opportunities").select(OPP_COLS).eq("owner_id", member.userId).in("stage", ["won", "lost"])
        .gte("closed_at", closedSince).order("closed_at", { ascending: false }).limit(50)
      : Promise.resolve({ data: [] }),
  ]);
  // Phase 5: open requests to or from me (RLS also lets a manager/admin see their team's); admins also see unrouted ones.
  const openReq = ["draft", "submitted", "assigned", "in_progress"];
  const [reqForMeQ, reqMineQ, reqWaitingQ, reqClosedQ] = await Promise.all([
    sb.from("requests").select(REQUEST_COLS).eq("owner_id", member.userId).in("status", ["assigned", "in_progress"])
      .order("promised_on", { ascending: true, nullsFirst: false }).limit(100),
    sb.from("requests").select(REQUEST_COLS).eq("creator_id", member.userId).in("status", openReq)
      .order("created_at", { ascending: false }).limit(100),
    member.role === "admin"
      ? sb.from("requests").select(REQUEST_COLS).is("owner_id", null).in("status", ["draft", "submitted"])
        .order("created_at", { ascending: true }).limit(100)
      : Promise.resolve({ data: [] }),
    tab === "requests"
      ? sb.from("requests").select(REQUEST_COLS).in("status", ["completed", "rejected"])
        .or(`creator_id.eq.${member.userId},owner_id.eq.${member.userId}`).gte("closed_at", weekAgo)
        .order("closed_at", { ascending: false }).limit(20)
      : Promise.resolve({ data: [] }),
  ]);
  const reqForMe = (reqForMeQ.data ?? []) as unknown as RequestRow[];
  const reqWaiting = (reqWaitingQ.data ?? []) as unknown as RequestRow[];
  const seenReq = new Set([...reqForMe, ...reqWaiting].map((r) => r.id));
  const reqMine = ((reqMineQ.data ?? []) as unknown as RequestRow[]).filter((r) => !seenReq.has(r.id));
  const reqClosed = (reqClosedQ.data ?? []) as unknown as RequestRow[];
  const reqOpen = reqForMe.length + reqWaiting.length + reqMine.length;
  const done = (doneQ.data ?? []) as TaskRow[];
  const tasks = (tasksQ.data ?? []) as TaskRow[];
  const opps = (oppsQ.data ?? []) as unknown as OppRow[];
  const closed = (closedQ.data ?? []) as unknown as OppRow[];
  // Item 22: tasks and their deal, both ways — each task names its deal; each deal lists its open tasks.
  const taskOppIds = [...new Set(tasks.map((x) => x.opportunity_id).filter((x): x is string => !!x))];
  const [taskOppsQ, oppTasksQ] = await Promise.all([
    taskOppIds.length
      ? sb.from("opportunities").select("id, description, account:accounts(name)").in("id", taskOppIds)
      : Promise.resolve({ data: [] }),
    tab === "opps" && opps.length
      ? sb.from("tasks").select(TASK_COLS).in("opportunity_id", opps.map((o) => o.id))
        .in("status", ["pending_ack", "open", "in_progress"]).order("due_on", { ascending: true, nullsFirst: false }).limit(300)
      : Promise.resolve({ data: [] }),
  ]);
  const oppLabel = new Map(((taskOppsQ.data ?? []) as unknown as { id: string; description: string; account: { name: string } | null }[])
    .map((o) => [o.id, { id: o.id, label: `${o.account?.name ?? "—"} — ${o.description}` }]));
  const tasksByOpp = new Map<string, TaskRow[]>();
  for (const x of (oppTasksQ.data ?? []) as TaskRow[]) tasksByOpp.set(x.opportunity_id!, [...(tasksByOpp.get(x.opportunity_id!) ?? []), x]);
  const people: People = new Map((peopleQ.data ?? []).map((p) => [p.user_id, { name: p.display_name, department: p.department }]));
  const me = (peopleQ.data ?? []).find((p) => p.user_id === member.userId);
  const v: Viewer = { userId: member.userId, role: member.role, department: me?.department ?? null };
  const assignable = member.role === "employee" ? [] :
    (peopleQ.data ?? []).filter((p) => p.active && p.user_id !== member.userId && canManage(v, p.user_id, people));

  const reqAssignable = member.role === "admin" ? (peopleQ.data ?? []).filter((p) => p.active) : [];
  const pending = tasks.filter((x) => x.status === "pending_ack");
  const active = tasks.filter((x) => x.status !== "pending_ack");
  const groups: { label: string; tone: string; list: TaskRow[] }[] = [
    { label: d.w.pendingAck, tone: "today", list: pending },
    // Phase 4 order: Today, Overdue, Upcoming, (no date), Done.
    { label: d.w.today, tone: "today", list: active.filter((x) => x.due_on === today) },
    { label: d.w.overdue, tone: "overdue", list: active.filter((x) => x.due_on && x.due_on < today) },
    { label: d.w.upcoming, tone: "", list: active.filter((x) => x.due_on && x.due_on > today) },
    { label: d.w.unscheduled, tone: "", list: active.filter((x) => !x.due_on) },
  ];
  const dueToday = groups[1].list.length;
  const overdue = groups[2].list.length;
  const fill = (s: string, n: number) => s.replace("{n}", fmtNumber(n, d.lang));
  const lead = tab === "opps" ? fill(d.ui.oppsLead, opps.length)
    : tab === "requests" ? (reqOpen ? fill(d.rq.lead, reqOpen) : d.rq.none)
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
            <Link href="/work" aria-current={tab === "tasks" ? "page" : undefined}>{d.ui.tabTasks} <span className="count">{fmtNumber(tasks.length, d.lang)}</span></Link>
            <Link href="/work?tab=opps" aria-current={tab === "opps" ? "page" : undefined}>{d.ui.tabOpps} <span className="count">{fmtNumber(opps.length, d.lang)}</span></Link>
            <Link href="/work?tab=requests" aria-current={tab === "requests" ? "page" : undefined} data-testid="tab-requests">
              {d.rq.tab} <span className="count">{fmtNumber(reqOpen, d.lang)}</span>
            </Link>
          </nav>
        </header>
        {tab === "requests" ? <RequestFlash d={d} sp={sp} /> : <Flash d={d} sp={sp} back={tab === "opps" ? "/work?tab=opps" : "/work"} />}

        {tab === "requests" ? (
          <section className="sheet" id="requests">
            {[
              { key: "forMe", label: d.rq.forMe, list: reqForMe, tone: "today" },
              { key: "waiting", label: d.rq.waiting, list: reqWaiting, tone: "overdue" },
              { key: "mine", label: d.rq.mine, list: reqMine, tone: "" },
              { key: "closed", label: d.rq.closed, list: reqClosed, tone: "done" },
            ].filter((g) => g.list.length).map((g) => (
              <div key={g.key} data-testid={`req-group-${g.key}`}>
                <h2 className={`group-label ${g.tone}`}>{g.label} <span className="count">{fmtNumber(g.list.length, d.lang)}</span></h2>
                <ul className="list">{g.list.map((r) => <RequestItem key={r.id} r={r} d={d} me={member.userId} isAdmin={member.role === "admin"}
                  people={people} assignable={reqAssignable} />)}</ul>
              </div>
            ))}
            {reqOpen + reqClosed.length === 0 && <div className="empty-state"><p>{d.rq.none}</p></div>}
            <AddRequest d={d} accounts={accountsQ.data ?? []} />
          </section>
        ) : tab === "tasks" ? (
          <section className="sheet" id="tasks">
            {tasks.length === 0 && done.length === 0 && <div className="empty-state"><p>{d.ui.emptyTasks}</p></div>}
            {groups.filter((g) => g.list.length).map((g) => (
              <div key={g.label}>
                <h2 className={`group-label ${g.tone}`}>{g.label} <span className="count">{fmtNumber(g.list.length, d.lang)}</span></h2>
                <ul className="list">{g.list.map((x) => <TaskItem key={x.id} t={x} d={d} v={v} people={people}
                  opp={x.opportunity_id ? oppLabel.get(x.opportunity_id) : undefined} />)}</ul>
              </div>
            ))}
            {done.length > 0 && (
              <div data-testid="done-section">
                <h2 className="group-label done">{d.w.doneSection} <span className="count">{fmtNumber(done.length, d.lang)}</span></h2>
                <ul className="list">{done.map((x) => <DoneItem key={x.id} t={x} d={d} />)}</ul>
              </div>
            )}
            <AddTask d={d} assignable={assignable} />
          </section>
        ) : (
          <section className="sheet" id="opps">
            <h2 className="visually-hidden">{d.ui.tabOpps}</h2>
            {opps.length + closed.length > 0 && <PipelineBoard d={d} opps={[...opps, ...closed]} />}
            {closed.length > 0 && <p className="muted board-hint">{d.w.board.closedHint}</p>}
            {opps.length === 0 ? <div className="empty-state"><p>{d.ui.emptyOpps}</p></div> : (
              <ul className="list">{opps.map((o) => <OppItem key={o.id} o={o} d={d} v={v} people={people} back="/work?tab=opps"
                tasks={tasksByOpp.get(o.id)} />)}</ul>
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
    <details className="add mt">
      <summary className="btn ghost"><IconPlus />{d.ui.newTask}</summary>
      <AppForm action={createTask} className="form-grid" msgs={formMsgs(d)} past={pastCheck(d, "due", cairoToday())} testId="new-task">
        <input type="hidden" name="key" value={randomUUID()} />
        <label>{d.w.taskTitle}<input className="input" name="title" required maxLength={300} dir="auto" /></label>
        <label>{d.w.due}<input className="input" type="date" dir="ltr" name="due" /></label>
        {assignable.length > 0 ? (
          <label>{d.w.assignee}
            <select className="input" name="assignee" defaultValue="">
              <option value="">{d.w.me}</option>
              {assignable.map((p) => <option key={p.user_id} value={p.user_id}>{p.display_name}</option>)}
            </select>
          </label>
        ) : <input type="hidden" name="assignee" value="" />}
        <div><button className="btn">{d.w.create}</button></div>
      </AppForm>
    </details>
  );
}

function AddOpp({ d, accounts, products }: { d: Dict; accounts: { id: string; name: string }[]; products: { id: string; name: string }[] }) {
  return (
    <details className="add mt">
      <summary className="btn ghost"><IconPlus />{d.ui.newOpp}</summary>
      <AppForm action={createOpportunity} className="form-grid" msgs={formMsgs(d)} past={pastCheck(d, "followDue", cairoToday())}>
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
        <label>{d.w.nextDate}<input className="input" name="followDue" type="date" dir="ltr" /></label>
        <div><button className="btn">{d.w.create}</button></div>
      </AppForm>
    </details>
  );
}
