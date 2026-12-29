import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { LANG_COOKIE, formMsgs, parseLang, t, type Dict } from "@/lib/i18n";
import { AppForm } from "@/components/app-form";
import { currentMember, supabaseServer } from "@/lib/supabase/server";
import { AssistantStatus, PublishRule } from "@/components/assistant-status";
import { loadAssistantHealth } from "@/lib/ai/status";
import { InviteForm } from "./invite-form";
import {
  mergeDirectory, previewDigest, revokeInvitation, saveDirectoryEntry, saveFollowupRules, saveRequestRoute, setDirectoryActive,
  setMemberActive,
} from "./actions";
import { REQUEST_KINDS } from "@/lib/domain/work";
import { splitDirectory, type DirEntry } from "@/lib/admin/directory";
import { ConfirmButton } from "@/components/confirm-button";
import { fmtMoney, fmtNumber } from "@/lib/format";

export default async function AdminPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const member = await currentMember();
  if (member?.role !== "admin") redirect("/chat");
  const lang = parseLang((await cookies()).get(LANG_COOKIE)?.value);
  const d = t(lang);
  const sb = await supabaseServer();

  const sp = await searchParams;
  const dirResult = sp.dir;
  const dirQ = typeof sp.q === "string" ? sp.q.slice(0, 100) : "";
  const [members, invites, budget, usage, accounts, products, health, dups, rulesQ, routesQ] = await Promise.all([
    sb.from("memberships").select("user_id, display_name, role, department, active").order("display_name"),
    sb.from("invitations").select("id, email, display_name, role").is("accepted_at", null).is("revoked_at", null),
    sb.from("ai_budget").select("cap_egp, reserved_egp, spent_egp, month").order("month", { ascending: false }).limit(1).maybeSingle(),
    sb.from("ai_usage").select("status, month").order("created_at", { ascending: false }).limit(5000),
    sb.from("accounts").select("id, name, aliases, location, active").order("name").limit(1000),
    sb.from("products").select("id, name, aliases, active").order("name").limit(1000),
    loadAssistantHealth(sb),
    sb.rpc("directory_duplicates"),
    sb.rpc("followup_settings"),
    sb.from("request_routes").select("kind, owner_id"),
  ]);
  const rules = (rulesQ.data ?? { digest_hour: 8, work_days: [0, 1, 2, 3, 4], escalate_after_days: null, stale_days: 14 }) as
    { digest_hour: number; work_days: number[]; escalate_after_days: number | null; stale_days: number };
  const routes = new Map(((routesQ.data ?? []) as { kind: string; owner_id: string }[]).map((r) => [r.kind, r.owner_id]));
  const rulesMsg = typeof sp.rules === "string" ? sp.rules : undefined;
  const month = budget.data?.month;
  const monthUsage = (usage.data ?? []).filter((u) => u.month === month);
  const roleLabel = { employee: d.roleEmployee, manager: d.roleManager, admin: d.roleAdmin } as const;
  const num = (n: number) => fmtNumber(n, lang);
  const egp = (n: number | string | undefined) =>
    fmtMoney(Number(n ?? 0), "EGP", lang);

  return (
    <main className="page"><div className="page-inner">
      <h1>{d.adminTitle}</h1>

      <AssistantStatus d={d} h={health} lang={lang} />

      <section className="panel">
        <h2>{d.aiBudget}</h2>
        <div className="stats">
          <div className="stat">{d.spent}<b>{egp(budget.data?.spent_egp)}</b></div>
          <div className="stat">{d.reserved}<b>{egp(budget.data?.reserved_egp)}</b></div>
          <div className="stat">{d.cap}<b>{budget.data ? egp(budget.data.cap_egp) : "—"}</b></div>
          <div className="stat">{d.calls}<b>{num(monthUsage.length)}</b></div>
          <div className="stat">{d.failures}<b>{num(monthUsage.filter((u) => u.status === "failed").length)}</b></div>
        </div>
      </section>

      <PublishRule d={d} />

      <section className="panel" id="rules" data-testid="followup-rules">
        <h2>{d.rules.title}</h2>
        <p className="muted">{d.rules.intro}</p>
        {rulesMsg && (
          <p className={`flash${rulesMsg === "invalid" || rulesMsg === "failed" ? " error" : ""}`} role="status" data-testid="rules-flash">
            {({ saved: d.rules.saved, route: d.rules.routeSaved, sent: d.rules.previewSent, empty: d.rules.previewEmpty,
              already: d.rules.previewAlready, invalid: d.rules.invalid } as Record<string, string>)[rulesMsg] ?? d.errorGeneric}
          </p>
        )}
        <form action={saveFollowupRules} className="form-grid">
          <label>{d.rules.digestHour}
            <select className="input" name="digestHour" defaultValue={String(rules.digest_hour)}>
              {[5, 6, 7, 8, 9, 10, 11, 12].map((h) => <option key={h} value={h}>{`${fmtNumber(h, lang)}:${lang === "ar" ? "٠٠" : "00"}`}</option>)}
            </select>
          </label>
          <fieldset className="days">
            <legend>{d.rules.workDays}</legend>
            {d.rules.days.map((name, i) => (
              <label key={name} className="check"><input type="checkbox" name="workDays" value={i} defaultChecked={rules.work_days.includes(i)} />{name}</label>
            ))}
          </fieldset>
          <label>{d.rules.escalate}
            <select className="input" name="escalate" defaultValue={rules.escalate_after_days == null ? "" : String(rules.escalate_after_days)}>
              <option value="">{d.rules.escalateOff}</option>
              {[1, 2, 3, 5, 7].map((n) => <option key={n} value={n}>{d.rules.escalateAfter.replace("{n}", fmtNumber(n, lang))}</option>)}
            </select>
          </label>
          <label>{d.rules.staleDays}<input className="input" type="number" name="staleDays" min={3} max={90} defaultValue={rules.stale_days} /></label>
          <div><button className="btn">{d.rules.save}</button></div>
        </form>

        <h3>{d.rules.routes}</h3>
        <p className="muted">{d.rules.routesIntro}</p>
        <ul className="rows">
          {REQUEST_KINDS.map((k) => (
            <li key={k}>
              <form action={saveRequestRoute} className="inline-form grow" data-testid={`route-${k}`}>
                <input type="hidden" name="kind" value={k} />
                <span className="grow">{d.rq.kind[k]}</span>
                <select className="input" name="owner" defaultValue={routes.get(k) ?? ""} aria-label={`${d.rq.owner}: ${d.rq.kind[k]}`}>
                  <option value="">{d.rules.nobody}</option>
                  {(members.data ?? []).filter((m) => m.active).map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name}</option>)}
                </select>
                <button className="btn ghost small">{d.w.save}</button>
              </form>
            </li>
          ))}
        </ul>
        <form action={previewDigest}><button className="btn ghost" data-testid="preview-digest">{d.rules.preview}</button></form>
      </section>

      <section className="panel">
        <h2>{d.invite}</h2>
        <InviteForm d={d} />
        <p className="muted">{d.inviteHint}</p>
      </section>

      {(invites.data?.length ?? 0) > 0 && (
        <section className="panel">
          <h2>{d.pendingInvites}</h2>
          <ul className="rows">
            {invites.data!.map((i) => (
              <li key={i.id}>
                <span className="grow">{i.display_name} · <span dir="ltr">{i.email}</span> · {roleLabel[i.role as keyof typeof roleLabel]}</span>
                <form action={revokeInvitation}>
                  <input type="hidden" name="id" value={i.id} />
                  <button className="btn ghost small">{d.revoke}</button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="panel">
        <h2>{d.members}</h2>
        <details className="roles-help" data-testid="roles-legend">
          <summary>{d.role}</summary>
          <dl>
            {(["employee", "manager", "admin"] as const).map((r) => (
              <div key={r}><dt>{roleLabel[r]}</dt><dd>{d.roleHelp[r]}</dd></div>
            ))}
          </dl>
        </details>
        <ul className="rows">
          {(members.data ?? []).map((m) => (
            <li key={m.user_id}>
              <span className="grow">
                {m.display_name} · {roleLabel[m.role as keyof typeof roleLabel]}{m.department ? ` · ${m.department}` : ""}
                {" "}<span className={m.active ? "muted" : "error"}>({m.active ? d.active : d.inactive})</span>
              </span>
              {m.user_id !== member.userId && (
                <form action={setMemberActive}>
                  <input type="hidden" name="userId" value={m.user_id} />
                  <input type="hidden" name="active" value={m.active ? "false" : "true"} />
                  <button className="btn ghost small">{m.active ? d.deactivate : d.activate}</button>
                </form>
              )}
            </li>
          ))}
        </ul>
      </section>
      <section className="panel" id="directory">
        <h2>{d.w.directory}</h2>
        {dirResult === "ok" && <p className="flash" role="status">{d.saved}</p>}
        {dirResult === "exists" && <p className="flash" role="status">{d.w.duplicate}</p>}
        {dirResult === "merged" && <p className="flash" role="status">{d.w.merged}</p>}
        {dirResult === "archived" && <p className="flash" role="status" data-testid="dir-flash">{d.w.archivedDone}</p>}
        {dirResult === "restored" && <p className="flash" role="status" data-testid="dir-flash">{d.w.restoredDone}</p>}
        {(dups.data ?? []).length > 0 && (
          <div className="dups" data-testid="duplicates">
            <h3>{d.w.possibleDups}</h3>
            <p className="muted">{d.w.dupHint}</p>
            <ul className="rows">
              {(dups.data as { kind: string; keep_id: string; keep_name: string; drop_id: string; drop_name: string }[]).map((x) => (
                <li key={x.drop_id} className="row">
                  <span className="grow"><bdi dir="auto">{x.keep_name}</bdi> ⟷ <bdi dir="auto">{x.drop_name}</bdi></span>
                  <form action={mergeDirectory}>
                    <input type="hidden" name="kind" value={x.kind} />
                    <input type="hidden" name="keep" value={x.keep_id} />
                    <input type="hidden" name="drop" value={x.drop_id} />
                    <ConfirmButton label={d.w.merge} className="btn small" confirmText={d.w.mergeConfirm.replaceAll("{keep}", x.keep_name).replaceAll("{drop}", x.drop_name)}
                      cancelLabel={d.ui.confirmNo} />
                  </form>
                </li>
              ))}
            </ul>
          </div>
        )}
        {(dirResult === "invalid" || dirResult === "failed") && <p className="flash error" role="alert">{d.w.errors[dirResult]}</p>}
        <form method="get" action="/admin#directory" className="row dir-search" role="search">
          <input className="input grow" type="search" name="q" defaultValue={dirQ} placeholder={d.w.dirSearch}
            aria-label={d.w.dirSearch} maxLength={100} dir="auto" data-testid="dir-search" />
          <button className="btn small">{d.w.dirSearchBtn}</button>
        </form>
        <DirList kind="account" d={d} q={dirQ} num={num} entries={(accounts.data ?? []) as DirEntry[]} />
        <details><summary>+ {d.w.addAccount}</summary><DirForm kind="account" d={d} /></details>
        <DirList kind="product" d={d} q={dirQ} num={num}
          entries={(products.data ?? []).map((p) => ({ ...p, location: null })) as DirEntry[]} />
        <details><summary>+ {d.w.addProduct}</summary><DirForm kind="product" d={d} /></details>
      </section>
    </div></main>
  );
}

function DirForm({ kind, d, entry }: {
  kind: "account" | "product"; d: Dict;
  entry?: { id: string; name: string; aliases: string[] | null; location?: string | null; active?: boolean };
}) {
  return (
    <AppForm action={saveDirectoryEntry} className="form-grid" msgs={formMsgs(d)}>
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="id" value={entry?.id ?? ""} />
      <label>{d.name}<input className="input" name="name" required maxLength={200} defaultValue={entry?.name} dir="auto" /></label>
      <label>{d.w.aliases}<input className="input" name="aliases" maxLength={2000} defaultValue={entry?.aliases?.join(", ")} dir="auto" /></label>
      {kind === "account"
        ? <label>{d.w.location}<input className="input" name="location" maxLength={200} defaultValue={entry?.location ?? ""} dir="auto" /></label>
        : entry && <>
          <input type="hidden" name="activeField" value="1" />
          {entry.active && <input type="hidden" name="active" value="on" />}
        </>}
      <button className="btn small">{entry ? d.w.save : d.w.create}</button>
    </AppForm>
  );
}


/** Item 25: search result for one kind: active entries (edit, archive), a merge-any-two form, and the archived
 *  ones apart with a restore button. */
function DirList({ kind, d, q, num, entries }: {
  kind: "account" | "product"; d: Dict; q: string; num: (n: number) => string; entries: DirEntry[];
}) {
  const { active, archived } = splitDirectory(entries, q);
  const all = entries.filter((e) => e.active);
  const label = (e: DirEntry) => `${e.name}${e.aliases?.length ? ` (${e.aliases.join(d.sep)})` : ""}${e.location ? `${d.sep}${e.location}` : ""}`;
  return (
    <div data-testid={`dir-${kind}`}>
      <h3>{kind === "account" ? d.w.accounts : d.w.products} ({num(active.length)})</h3>
      {active.length === 0 && q && <p className="muted">{d.w.dirNoMatch}</p>}
      <ul className="rows">
        {active.map((e) => (
          <li key={e.id} className="row" data-testid="dir-row">
            <details className="grow">
              <summary><bdi dir="auto">{label(e)}</bdi></summary>
              <DirForm kind={kind} d={d} entry={e} />
            </details>
            <form action={setDirectoryActive}>
              <input type="hidden" name="kind" value={kind} />
              <input type="hidden" name="id" value={e.id} />
              <input type="hidden" name="active" value="false" />
              <ConfirmButton label={d.w.archive} confirmText={d.w.archiveConfirm.replaceAll("{name}", e.name)} cancelLabel={d.ui.confirmNo} />
            </form>
          </li>
        ))}
      </ul>
      {all.length > 1 && (
        <details className="merge-pick" data-testid={`merge-${kind}`}>
          <summary>{d.w.mergePick}</summary>
          <AppForm action={mergeDirectory} className="form-grid" msgs={formMsgs(d)}>
            <input type="hidden" name="kind" value={kind} />
            <label>{d.w.mergeDrop}
              <select className="input" name="drop" required defaultValue="">
                <option value="" disabled>—</option>
                {all.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
            </label>
            <label>{d.w.mergeKeep}
              <select className="input" name="keep" required defaultValue="">
                <option value="" disabled>—</option>
                {all.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
            </label>
            <ConfirmButton label={d.w.merge} className="btn small" confirmText={d.w.mergeIntoConfirm} cancelLabel={d.ui.confirmNo} />
          </AppForm>
        </details>
      )}
      {archived.length > 0 && (
        <details className="archived" data-testid={`archived-${kind}`}>
          <summary>{d.w.archivedList} ({num(archived.length)})</summary>
          <p className="muted">{d.w.archivedHint}</p>
          <ul className="rows">
            {archived.map((e) => (
              <li key={e.id} className="row">
                <span className="grow muted"><bdi dir="auto">{label(e)}</bdi></span>
                <form action={setDirectoryActive}>
                  <input type="hidden" name="kind" value={kind} />
                  <input type="hidden" name="id" value={e.id} />
                  <input type="hidden" name="active" value="true" />
                  <button className="btn small ghost">{d.w.restore}</button>
                </form>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
