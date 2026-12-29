import { randomUUID } from "node:crypto";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { addDays, cairoToday } from "@/lib/domain/dates";
import { LANG_COOKIE, formMsgs, parseLang, pastCheck, t, type Dict } from "@/lib/i18n";
import { AppForm } from "@/components/app-form";
import { currentMember, supabaseServer } from "@/lib/supabase/server";
import {
  briefing, clusters, facts, weekReport, stageCounts, teamRows, weekly,
  type DEntry, type DNote, type DOpp, type DPerson, type DTask,
} from "@/lib/dashboard/build";
import { IconChevron, IconPlus } from "@/components/icons";
import { PrintButton } from "@/components/print-button";
import { productLines, type LineOpp, type ProductLine } from "@/lib/dashboard/lines";
import { saveDirectoryEntry } from "../admin/actions";
import {
  Flash, OPP_COLS, initial, OppItem, TaskItem, canManage, fmtDay, fmtMoney, type OppRow, type People, type TaskRow, type Viewer,
} from "@/components/work";
import { createTask } from "../work/actions";
import { reviewKnowledge } from "../knowledge/actions";
import { loadReviewQueue } from "@/lib/knowledge/review";
import { needsYou } from "@/lib/dashboard/needs";
import { KnowledgeUndo } from "@/components/knowledge-undo";
import { fmtDate, fmtNumber, localDigits } from "@/lib/format";

type PipelineRow = { stage: string; currency: string | null; opportunities: number; with_value: number; total_value: number | null };
const LIMIT = 8;

/** Owner/manager view of everything the team recorded. Every row is read through RLS (managers: their department). */
export default async function DashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const member = await currentMember();
  if (!member) redirect("/login");
  const lang = parseLang((await cookies()).get(LANG_COOKIE)?.value);
  const d = t(lang);
  if (member.role === "employee") {
    return <main className="page"><div className="page-inner"><p className="notice">{d.w.managersOnly}</p></div></main>;
  }
  const sp = await searchParams;
  const sb = await supabaseServer();
  const today = cairoToday();
  const since = `${addDays(today, -56)}T00:00:00Z`;

  const [tasksQ, oppsQ, notesQ, accountsQ, productsQ, peopleQ, pipeQ, review, changesQ, requestsQ] = await Promise.all([
    sb.from("tasks").select("id, title, due_on, status, version, assignee_id, creator_id, opportunity_id, updated_at, done_at")
      .or(`status.in.(pending_ack,open,in_progress),done_at.gte.${since}`).limit(2000),
    sb.from("opportunities").select(`${OPP_COLS}, account_id, product_id, created_at`).limit(2000),
    sb.from("knowledge_items").select("id, title, content, kind, status, author_id, created_at")
      .in("status", ["draft", "published"]).order("created_at", { ascending: false }).limit(1000),
    sb.from("accounts").select("id, name, aliases").limit(1000),
    sb.from("products").select("id, name, aliases").limit(1000),
    sb.from("memberships").select("user_id, display_name, department, active, is_test").order("display_name"),
    sb.rpc("pipeline_summary"),
    loadReviewQueue<DNote>(sb),
    sb.rpc("week_changes"),
    // Phase 5: open requests this person can see (RLS: theirs, their team's; admins: everyone's).
    sb.from("requests").select("kind, status, owner_id, promised_on").in("status", ["draft", "submitted", "assigned", "in_progress"]).limit(2000),
  ]);
  const openRequests = (requestsQ.data ?? []) as { kind: string; status: string; owner_id: string | null; promised_on: string | null }[];
  const tasks = (tasksQ.data ?? []) as DTask[];
  const opps = (oppsQ.data ?? []) as unknown as (DOpp & OppRow)[];
  const notes = (notesQ.data ?? []) as DNote[];
  const people = (peopleQ.data ?? []) as DPerson[];
  const pipe = (pipeQ.data ?? []) as PipelineRow[];
  const peopleMap: People = new Map(people.map((p) => [p.user_id, { name: p.display_name, department: p.department }]));
  const me = people.find((p) => p.user_id === member.userId);
  const v: Viewer = { userId: member.userId, role: member.role, department: me?.department ?? null };
  const isAdmin = member.role === "admin";
  // Item 23: test accounts never appear in the team table or the weekly report.
  const team = people.filter((p) => !p.is_test && (isAdmin || canManage(v, p.user_id, peopleMap)));
  const changes = (changesQ.data ?? []) as Change[];

  const f = facts({ today, tasks, opps, notes, review: isAdmin ? review : [] });
  const money = Object.entries(pipe.reduce<Record<string, number>>((acc, r) => {
    if (r.currency && r.total_value != null) acc[r.currency] = (acc[r.currency] ?? 0) + Number(r.total_value);
    return acc;
  }, {})).map(([c, val]) => fmtMoney(Math.round(val * 100) / 100, c, d));
  const unknown = pipe.reduce((n, r) => n + (r.opportunities - r.with_value), 0);
  const overdueBy = [...new Set(f.overdue.map((x) => x.assignee_id))].map((id) => peopleMap.get(id)?.name ?? "—").slice(0, 2);
  const story = briefing(lang, f, money, overdueBy, isAdmin);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: "Africa/Cairo" }).format(new Date()));
  const hello = (hour < 12 ? d.dash.morning : d.dash.evening).replace("{name}", member.displayName.split(" ")[0]);
  const stages = stageCounts(f.openOpps);
  const maxStage = Math.max(1, ...stages.map((s) => s.count));
  const rows = teamRows({ today, people: team, tasks, opps });
  const report = weekReport({ today, people: team, tasks, opps, notes });
  const byCustomer = clusters({ entries: (accountsQ.data ?? []) as DEntry[], key: "account_id", opps, tasks, notes });
  const lines = productLines({
    opps: opps as unknown as LineOpp[], products: (productsQ.data ?? []) as DEntry[], accounts: (accountsQ.data ?? []) as DEntry[], tasks, notes,
  });
  const topLine = lines.find((l) => l.open > 0);
  const weeks = weekly({ today, tasks, opps, notes });
  const maxWeek = Math.max(1, ...weeks.map((w) => w.count));
  const kinds = Object.entries(notes.reduce<Record<string, number>>((acc, n) => ({ ...acc, [n.kind]: (acc[n.kind] ?? 0) + 1 }), {}))
    .sort((a, b) => b[1] - a[1]);
  const mine = tasks.filter((x) => x.assignee_id === member.userId);
  const needs = needsYou({
    overdue: f.overdue.length, review: f.drafts.length, stale: f.stale.length, isAdmin,
    mineToday: mine.filter((x) => ["open", "in_progress"].includes(x.status) && x.due_on === today).length,
    pendingAck: mine.filter((x) => x.status === "pending_ack").length,
    lateCollections: openRequests.filter((r) => r.kind === "collection" && r.promised_on && r.promised_on < today).length,
    myRequests: openRequests.filter((r) => r.owner_id === member.userId && ["assigned", "in_progress"].includes(r.status)).length,
    unrouted: openRequests.filter((r) => !r.owner_id).length,
  });
  const decisions = f.overdue.length + f.stale.length + (isAdmin ? f.drafts.length : 0);
  const assignable = team.filter((p) => p.active && p.user_id !== member.userId);

  return (
    <main className="page">
      <div className="page-inner wide">
        <h1 className="visually-hidden">{d.dash.title}</h1>
        <section className="briefing" aria-label={d.dash.title}>
          <p className="hello">{hello}</p>
          <p className="story">
            {[...story, ...(topLine ? [{ text: ` ${d.dash.topLine}` }, { text: `${topLine.label} (${fmtNumber(topLine.open, d.lang)} ${d.dash.openOpps2})`, href: "#lines" }, { text: "." }] : [])].map((s: { text: string; href?: string; hot?: boolean }, i) => s.href
              ? <a key={i} href={s.href} className={s.hot ? "hot" : undefined}>{s.text}</a>
              : <span key={i}>{s.text}</span>)}
          </p>
          {needs.length > 0 ? (
            <ul className="needs" aria-label={d.dash.needsTitle} data-testid="needs">
              {needs.map((n) => (
                <li key={n.key}>
                  <a href={n.href}><b>{fmtNumber(n.count, d.lang)}</b><span>{d.dash.needs[n.key]}</span>
                    <span className="arrow flip" aria-hidden>→</span></a>
                </li>
              ))}
            </ul>
          ) : <p className="hello mt" data-testid="needs-clear">{d.dash.allClear}</p>}
        </section>
        <Flash d={d} sp={sp} back="/dashboard" />
        <KnowledgeUndo d={d} sp={sp} back="/dashboard#decide" />

        <div className="grid-2">
          <section className="sheet" id="decide">
            <div className="sheet-head"><h2>{d.dash.decide} <span className="count">{fmtNumber(decisions, d.lang)}</span></h2></div>
            {decisions === 0 && <div className="empty-state"><p>{d.dash.decideEmpty}</p></div>}
            {f.overdue.length > 0 && (
              <>
                <h3 className="group-label overdue">{d.dash.overdueTask} <span className="count">{fmtNumber(f.overdue.length, d.lang)}</span></h3>
                <ul className="list">
                  {f.overdue.slice(0, LIMIT).map((x) => (
                    <TaskItem key={x.id} t={x as TaskRow} d={d} v={v} people={peopleMap} back="/dashboard" />
                  ))}
                </ul>
              </>
            )}
            {f.stale.length > 0 && (
              <>
                <h3 className="group-label today">{d.dash.staleOpp} <span className="count">{fmtNumber(f.stale.length, d.lang)}</span></h3>
                <ul className="list">
                  {(f.stale as (DOpp & OppRow)[]).slice(0, LIMIT).map((o) => (
                    <OppItem key={o.id} o={o} d={d} v={v} people={peopleMap} back="/dashboard" showUpdated />
                  ))}
                </ul>
              </>
            )}
            {isAdmin && f.drafts.length > 0 && (
              <>
                <h3 className="group-label">{d.dash.reviewNote} <span className="count" data-testid="review-count">{fmtNumber(f.drafts.length, d.lang)}</span></h3>
                <ul className="list">
                  {f.drafts.slice(0, LIMIT).map((n) => (
                    <li key={n.id} className="item">
                      <span className="lead" aria-hidden>i</span>
                      <Link className="title" href={`/knowledge?item=${n.id}`} dir="auto">{localDigits(n.title, d.lang)}</Link>
                      <span className="meta">{peopleMap.get(n.author_id)?.name ?? "—"} <span>{fmtDay(n.created_at.slice(0, 10), d)}</span></span>
                      <div className="row-actions">
                        <form action={reviewKnowledge}>
                          <input type="hidden" name="id" value={n.id} />
                          <input type="hidden" name="back" value="/dashboard" />
                          <button className="btn small" name="action" value={n.kind === "policy_draft" ? "approve_policy" : "publish"}>
                            {n.kind === "policy_draft" ? d.kActions.approve_policy : d.dash.publish}
                          </button>
                        </form>
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {assignable.length > 0 && (
              <details className="add mt">
                <summary className="btn ghost"><IconPlus />{d.dash.assign}</summary>
                <AppForm action={createTask} className="form-grid" msgs={formMsgs(d)} past={pastCheck(d, "due", today)}>
                  <input type="hidden" name="key" value={randomUUID()} />
                  <input type="hidden" name="back" value="/dashboard" />
                  <label>{d.w.taskTitle}<input className="input" name="title" required maxLength={300} dir="auto" /></label>
                  <label>{d.w.assignee}
                    <select className="input" name="assignee" required defaultValue="">
                      <option value="" disabled>…</option>
                      {assignable.map((p) => <option key={p.user_id} value={p.user_id}>{p.display_name}</option>)}
                    </select>
                  </label>
                  <label>{d.w.due}<input className="input" type="date" dir="ltr" name="due" /></label>
                  <div><button className="btn">{d.w.create}</button></div>
                </AppForm>
              </details>
            )}
          </section>

          <div className="col">
            <section className="sheet" id="pipeline">
              <div className="sheet-head"><h2>{d.dash.pipeline} <span className="count">{fmtNumber(f.openOpps.length, d.lang)}</span></h2></div>
              {f.openOpps.length === 0 ? <div className="empty-state"><p>{d.dash.pipelineEmpty}</p></div> : (
                <>
                  <div className="pipeline" data-testid="pipeline">
                    {stages.map((s) => (
                      <div key={s.stage} className="stage-row">
                        <span>{d.w.stage[s.stage]}</span>
                        <span className="bar" aria-hidden><span className={s.count ? undefined : "zero"} style={{ "--pct": `${(s.count / maxStage) * 100}%` } as React.CSSProperties} /></span>
                        <b>{fmtNumber(s.count, d.lang)}</b>
                      </div>
                    ))}
                  </div>
                  <div className="totals">
                    {money.map((m) => <div key={m}><b>{m}</b><span className="muted">{d.w.total}</span></div>)}
                    {unknown > 0 && <div><b>{fmtNumber(unknown, d.lang)}</b><span className="muted">{d.w.unknownCount.replace("{n} ", "")}</span></div>}
                  </div>
                </>
              )}
            </section>
            <section className="sheet">
              <div className="sheet-head"><h2>{d.dash.activity}</h2></div>
              <div className="spark" aria-hidden>
                {weeks.map((w, i) => (
                  <span key={w.start} className={i === weeks.length - 1 ? "now" : undefined} style={{ "--h": `${(w.count / maxWeek) * 100}%` } as React.CSSProperties} title={fmtNumber(w.count, d.lang)} />
                ))}
              </div>
              <div className="spark-labels" aria-hidden>{weeks.map((w) => <span key={w.start}>{fmtNumber(w.count, d.lang)}</span>)}</div>
              <p className="muted mt">{d.dash.activityHint}</p>
              <table className="visually-hidden">
                <tbody>{weeks.map((w) => <tr key={w.start}><td>{fmtDate(w.start, d.lang)}</td><td>{fmtNumber(w.count, d.lang)}</td></tr>)}</tbody>
              </table>
            </section>
          </div>
        </div>

        <Lines lines={lines} d={d} people={peopleMap} isAdmin={isAdmin} accounts={(accountsQ.data ?? []) as DEntry[]} />

        <section className="sheet" id="report">
          <div className="sheet-head"><h2>{d.dash.report}</h2><PrintButton label={d.dash.print} /></div>
          <p className="muted sub">{d.dash.reportHint}</p>
          <div className="report">
            {report.map((r) => (
              <article key={r.id} className="report-person">
                <h3>{r.name}</h3>
                <p className="report-counts">
                  <span><b>{fmtNumber(r.notes, d.lang)}</b> {d.dash.savedNotes}</span>
                  <span><b>{fmtNumber(r.opps, d.lang)}</b> {d.dash.newOpps}</span>
                  <span><b>{fmtNumber(r.done, d.lang)}</b> {d.dash.doneTasks}</span>
                </p>
                {r.lines.length === 0 ? <p className="muted">{d.dash.nothingYet}</p> : (
                  <ul>
                    {r.lines.slice(0, 6).map((l) => (
                      <li key={`${l.kind}-${l.id}`}>
                        <span className={`badge ${l.kind === "note" ? "" : l.kind === "opp" ? "nile" : "done"}`}>
                          {l.kind === "note" ? d.dash.lineNote : l.kind === "opp" ? d.dash.lineOpp : d.dash.lineDone}
                        </span>{" "}
                        {l.kind === "note" ? <Link href={`/knowledge?item=${l.id}`} dir="auto">{localDigits(l.text, d.lang)}</Link> : <span dir="auto">{localDigits(l.text, d.lang)}</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            ))}
          </div>
        </section>

        <WeekChanges d={d} changes={changes} lang={lang} />

        <section className="sheet" id="team">
          <div className="sheet-head"><h2>{d.dash.team} <span className="count">{fmtNumber(rows.length, d.lang)}</span></h2></div>
          <div className="scroll-x">
            <table className="table">
              <thead><tr>
                <th>{d.dash.person}</th><th className="num">{d.dash.openTasks}</th><th className="num">{d.dash.overdueCol}</th>
                <th className="num">{d.dash.doneWeek}</th><th className="num">{d.dash.openOpps}</th><th>{d.dash.lastSeen}</th>
              </tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.name}</td>
                    <td className="num">{fmtNumber(r.open, d.lang)}</td>
                    <td className={`num ${r.overdue ? "hot" : ""}`}>{fmtNumber(r.overdue, d.lang)}</td>
                    <td className="num">{fmtNumber(r.doneWeek, d.lang)}</td>
                    <td className="num">{fmtNumber(r.opps, d.lang)}</td>
                    <td className="muted">{r.last ? fmtDay(r.last.slice(0, 10), d) : d.dash.never}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <Clusters title={d.dash.byCustomer} list={byCustomer} d={d} />

        <section className="sheet">
          <div className="sheet-head"><h2>{d.dash.byTopic} <span className="count">{fmtNumber(notes.length, d.lang)}</span></h2><Link className="btn ghost small" href="/knowledge">{d.dash.open}</Link></div>
          {kinds.length === 0 ? <div className="empty-state"><p>{d.dash.groupEmpty}</p></div> : (
            <div className="stats">
              {kinds.map(([k, n]) => <div key={k} className="stat">{d.kKind[k as keyof Dict["kKind"]] ?? k}<b>{fmtNumber(n, d.lang)}</b></div>)}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

function Clusters({ title, list, d }: { title: string; list: ReturnType<typeof clusters>; d: Dict }) {
  const sep = d.dateLocale.startsWith("ar") ? "، " : ", ";
  return (
    <section className="sheet">
      <div className="sheet-head"><h2>{title} <span className="count">{fmtNumber(list.length, d.lang)}</span></h2></div>
      {list.length === 0 ? <div className="empty-state"><p>{d.dash.groupEmpty}</p></div> : (
        <ul className="list">
          {list.slice(0, 12).map((c) => (
            <li key={c.id} className="p0">
              <details className="cluster">
                <summary>
                  <span className="avatar" aria-hidden>
                    {initial(c.name)}
                  </span>
                  <span>
                    <span className="name">{c.name}</span>
                    <span className="muted block">
                      {[c.opps.length && `${fmtNumber(c.opps.length, d.lang)} ${d.dash.opps}`, c.tasks.length && `${fmtNumber(c.tasks.length, d.lang)} ${d.dash.tasks}`,
                        c.notes.length && `${fmtNumber(c.notes.length, d.lang)} ${d.dash.notes}`].filter(Boolean).join(sep)}
                    </span>
                  </span>
                  <IconChevron />
                </summary>
                <div className="cluster-body">
                  {c.opps.slice(0, 6).map((o) => (
                    <div key={o.id} className="line">
                      <span className={`badge ${o.stage === "won" ? "won" : o.stage === "lost" ? "lost" : "nile"}`}>{d.w.stage[o.stage]}</span>{" "}
                      {localDigits(o.description ?? "", d.lang)}{o.quantity != null ? ` (${fmtNumber(o.quantity, d.lang)})` : ""}
                    </div>
                  ))}
                  {c.tasks.slice(0, 4).map((x) => (
                    <div key={x.id} className="line">
                      <span className="badge">{x.due_on ? fmtDay(x.due_on, d) : d.w.noDue}</span> <bdi dir="auto">{localDigits(x.title, d.lang)}</bdi>
                    </div>
                  ))}
                  {c.notes.slice(0, 6).map((n) => (
                    <div key={n.id} className="line">
                      <span className={`badge ${n.status === "draft" ? "draft" : "published"}`}>{d.kKind[n.kind as keyof Dict["kKind"]] ?? n.kind}</span>{" "}
                      <Link href={`/knowledge?item=${n.id}`} dir="auto">{localDigits(n.title, d.lang)}</Link>
                    </div>
                  ))}
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Lines({ lines, d, people, isAdmin, accounts }: { lines: ProductLine[]; d: Dict; people: People; isAdmin: boolean; accounts: DEntry[] }) {
  const sep = d.dateLocale.startsWith("ar") ? "، " : ", ";
  const accountName = (id: string) => accounts.find((a) => a.id === id)?.name ?? "—";
  return (
    <section className="sheet" id="lines">
      <div className="sheet-head"><h2>{d.dash.lines} <span className="count">{fmtNumber(lines.length, d.lang)}</span></h2></div>
      <p className="muted sub">{d.dash.linesHint}</p>
      {lines.length === 0 ? <div className="empty-state"><p>{d.dash.linesEmpty}</p></div> : (
        <div className="lines">
          {lines.map((l) => {
            const max = Math.max(1, l.open);
            return (
              <article key={l.key} className="line-card" data-testid="product-line">
                <header>
                  <h3 dir="auto">{l.label}</h3>
                  {l.source === "auto" && <span className="badge attention" title={d.dash.autoHint}>{d.dash.auto}</span>}
                </header>
                <div className="line-figures">
                  <div><b>{fmtNumber(l.open, d.lang)}</b><span>{d.dash.openOpps2}</span></div>
                  {l.quantity > 0 && <div><b>{fmtNumber(l.quantity, d.lang)}</b><span>{d.dash.units}</span></div>}
                  {l.won > 0 && <div><b>{fmtNumber(l.won, d.lang)}</b><span>{d.dash.wonCount}</span></div>}
                </div>
                {l.open > 0 && (
                  <div className="stagebar" role="img" aria-label={l.stages.map((s) => `${d.w.stage[s.stage]} ${fmtNumber(s.count, d.lang)}`).join(sep)}>
                    {l.stages.map((s, i) => s.count > 0 && (
                      <span key={s.stage} className={`seg s${i}`} style={{ "--grow": s.count / max } as React.CSSProperties} title={`${d.w.stage[s.stage]}: ${fmtNumber(s.count, d.lang)}`}>
                        {d.w.stage[s.stage]} {fmtNumber(s.count, d.lang)}
                      </span>
                    ))}
                  </div>
                )}
                <p className="muted line-meta">
                  {[...Object.entries(l.money).map(([c, v]) => fmtMoney(Math.round(v * 100) / 100, c, d)),
                    l.unpriced ? d.dash.unpriced.replace("{n}", fmtNumber(l.unpriced, d.lang)) : "",
                    d.dash.atCustomers.replace("{n}", fmtNumber(l.customers.length, d.lang)),
                    d.dash.byPeople.replace("{n}", fmtNumber(l.people.length, d.lang))].filter(Boolean).join(sep)}
                </p>
                <details className="cluster">
                  <summary><span className="name">{d.dash.showOpps}</span><IconChevron /></summary>
                  <div className="cluster-body">
                    {l.opps.map((o) => (
                      <div key={o.id} className="line">
                        <span className={`badge ${o.stage === "won" ? "won" : o.stage === "lost" ? "lost" : "nile"}`}>{d.w.stage[o.stage]}</span>{" "}
                        <b>{o.account?.name ?? accountName(o.account_id)}</b>{sep}<span dir="auto">{localDigits(o.description ?? "", d.lang)}</span>
                        {o.quantity != null ? ` (${o.quantity})` : ""}
                        <span className="muted">{sep}{people.get(o.owner_id)?.name ?? "—"}</span>
                      </div>
                    ))}
                    {l.notes.slice(0, 4).map((n) => (
                      <div key={n.id} className="line">
                        <span className="badge">{d.kKind[n.kind as keyof Dict["kKind"]] ?? n.kind}</span>{" "}
                        <Link href={`/knowledge?item=${n.id}`} dir="auto">{localDigits(n.title, d.lang)}</Link>
                      </div>
                    ))}
                  </div>
                </details>
                {isAdmin && l.source === "auto" && (
                  <form action={saveDirectoryEntry} className="no-print">
                    <input type="hidden" name="kind" value="product" />
                    <input type="hidden" name="id" value="" />
                    <input type="hidden" name="name" value={l.label} />
                    <input type="hidden" name="aliases" value={l.label} />
                    <input type="hidden" name="back" value="/dashboard" />
                    <button className="btn quiet small" title={d.dash.pinHint}>{d.dash.pin}</button>
                  </form>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

type Change = { at: string; actor_name: string; entity: string; entity_id: string; action: string; label: string | null; detail: Record<string, string> | null };

/** Item 23: what changed in the last 7 days, newest first (test accounts left out by the database). */
function WeekChanges({ d, changes, lang }: { d: Dict; changes: Change[]; lang: string }) {
  const verb = (c: Change) => {
    const map = d.dash.change[c.entity as keyof Dict["dash"]["change"]] as Record<string, string> | undefined;
    const v = map?.[c.action] ?? c.action;
    return v.replace("{to}", d.w.stage[(c.detail?.to ?? "") as keyof Dict["w"]["stage"]] ?? c.detail?.to ?? "");
  };
  const href = (c: Change) => c.entity === "knowledge_item" ? `/knowledge?item=${c.entity_id}` : c.entity === "opportunity" ? "#lines" : undefined;
  return (
    <section className="sheet" id="changes" data-testid="week-changes">
      <h2>{d.dash.changes}</h2>
      <p className="muted sub">{d.dash.changesHint}</p>
      {changes.length === 0 ? <p className="muted">{d.dash.changesNone}</p> : (
        <ul className="rows changes">
          {changes.map((c, i) => (
            <li key={`${c.entity_id}-${c.at}-${i}`}>
              <span className={`badge ${c.action === "stage_changed" && c.detail?.to === "won" ? "won" : c.action === "stage_changed" && c.detail?.to === "lost" ? "lost" : ""}`}>{verb(c)}</span>
              <span className="grow">{href(c) ? <a href={href(c)} dir="auto">{localDigits(c.label ?? "—", d.lang)}</a> : <bdi dir="auto">{localDigits(c.label ?? "—", d.lang)}</bdi>}</span>
              <span className="muted">{c.actor_name}{d.sep}{fmtDate(c.at, lang === "en" ? "en" : "ar")}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
