import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { addDays, cairoToday } from "@/lib/domain/dates";
import { LANG_COOKIE, parseLang, t, type Dict } from "@/lib/i18n";
import { currentMember, supabaseServer } from "@/lib/supabase/server";
import {
  Flash, OPP_COLS, OppItem, TASK_COLS, TaskItem, fmtMoney, type OppRow, type People, type TaskRow, type Viewer,
} from "@/components/work";
import type { Stage } from "@/lib/domain/work";

type PipelineRow = { stage: Stage; currency: string | null; opportunities: number; with_value: number; total_value: number | null };

/** Team view for managers (their department, via RLS) and admins (whole workspace). */
export default async function ManagePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const member = await currentMember();
  if (!member) redirect("/login");
  const lang = parseLang((await cookies()).get(LANG_COOKIE)?.value);
  const d = t(lang);
  if (member.role === "employee") return <main className="page"><p className="notice">{d.w.managersOnly}</p></main>;
  const sp = await searchParams;
  const sb = await supabaseServer();
  const today = cairoToday();
  const staleBefore = `${addDays(today, -14)}T00:00:00Z`;

  const [pipeQ, overdueQ, staleQ, peopleQ] = await Promise.all([
    sb.rpc("pipeline_summary"),
    sb.from("tasks").select(TASK_COLS).in("status", ["pending_ack", "open", "in_progress"]).lt("due_on", today)
      .order("due_on", { ascending: true }).limit(200),
    sb.from("opportunities").select(OPP_COLS).not("stage", "in", "(won,lost)")
      .or(`updated_at.lt.${staleBefore},next_action_date.lt.${today}`).order("updated_at", { ascending: true }).limit(100),
    sb.from("memberships").select("user_id, display_name, department"),
  ]);
  const people: People = new Map((peopleQ.data ?? []).map((p) => [p.user_id, { name: p.display_name, department: p.department }]));
  const me = (peopleQ.data ?? []).find((p) => p.user_id === member.userId);
  const v: Viewer = { userId: member.userId, role: member.role, department: me?.department ?? null };
  const pipeline = (pipeQ.data ?? []) as PipelineRow[];
  const overdue = (overdueQ.data ?? []) as TaskRow[];
  const stale = (staleQ.data ?? []) as unknown as OppRow[];

  return (
    <main className="page">
      <h1>{d.w.mTitle}</h1>
      <Flash d={d} sp={sp} />
      <section className="panel">
        <h2>{d.w.pipeline}</h2>
        <Pipeline rows={pipeline} d={d} />
      </section>
      <section className="panel">
        <h2>{d.w.teamOverdue} ({overdue.length})</h2>
        {overdue.length === 0 ? <p className="muted">{d.w.noTasks}</p> : (
          <ul className="rows">{overdue.map((x) => <TaskItem key={x.id} t={x} d={d} v={v} people={people} back="/manage" />)}</ul>
        )}
      </section>
      <section className="panel">
        <h2>{d.w.stale} ({stale.length})</h2>
        <p className="muted">{d.w.staleHint}</p>
        {stale.length > 0 && (
          <ul className="rows">
            {stale.map((o) => <OppItem key={o.id} o={o} d={d} v={v} people={people} back="/manage" showUpdated />)}
          </ul>
        )}
      </section>
    </main>
  );
}

/** Totals per stage and currency. Values are never converted or guessed; unknown values are counted apart. */
function Pipeline({ rows, d }: { rows: PipelineRow[]; d: Dict }) {
  if (!rows.length) return <p className="muted">{d.w.noOpps}</p>;
  const stages = [...new Set(rows.map((r) => r.stage))];
  return (
    <table className="table" data-testid="pipeline">
      <thead><tr><th>{d.w.stageCol}</th><th>{d.w.count}</th><th>{d.w.total}</th></tr></thead>
      <tbody>
        {stages.map((s) => {
          const list = rows.filter((r) => r.stage === s);
          const count = list.reduce((n, r) => n + r.opportunities, 0);
          const unknown = list.reduce((n, r) => n + (r.opportunities - r.with_value), 0);
          return (
            <tr key={s}>
              <td>{d.w.stage[s]}</td>
              <td>{count}</td>
              <td>
                {list.filter((r) => r.currency && r.total_value != null).map((r) => (
                  <div key={r.currency}>{fmtMoney(r.total_value!, r.currency!, d)}</div>
                ))}
                {unknown > 0 && <div className="muted">{d.w.unknownCount.replace("{n}", String(unknown))}</div>}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
