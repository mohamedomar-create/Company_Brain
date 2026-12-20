import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { LANG_COOKIE, formMsgs, parseLang, t, type Dict } from "@/lib/i18n";
import { AppForm } from "@/components/app-form";
import { currentMember, supabaseServer } from "@/lib/supabase/server";
import { AssistantStatus, PublishRule } from "@/components/assistant-status";
import { loadAssistantHealth } from "@/lib/ai/status";
import { InviteForm } from "./invite-form";
import { mergeDirectory, revokeInvitation, saveDirectoryEntry, setMemberActive } from "./actions";
import { ConfirmButton } from "@/components/confirm-button";
import { fmtMoney, fmtNumber } from "@/lib/format";

export default async function AdminPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const member = await currentMember();
  if (member?.role !== "admin") redirect("/chat");
  const lang = parseLang((await cookies()).get(LANG_COOKIE)?.value);
  const d = t(lang);
  const sb = await supabaseServer();

  const dirResult = (await searchParams).dir;
  const [members, invites, budget, usage, accounts, products, health, dups] = await Promise.all([
    sb.from("memberships").select("user_id, display_name, role, department, active").order("display_name"),
    sb.from("invitations").select("id, email, display_name, role").is("accepted_at", null).is("revoked_at", null),
    sb.from("ai_budget").select("cap_egp, reserved_egp, spent_egp, month").order("month", { ascending: false }).limit(1).maybeSingle(),
    sb.from("ai_usage").select("status, month").order("created_at", { ascending: false }).limit(5000),
    sb.from("accounts").select("id, name, aliases, location").order("name").limit(1000),
    sb.from("products").select("id, name, aliases, active").order("name").limit(1000),
    loadAssistantHealth(sb),
    sb.rpc("directory_duplicates"),
  ]);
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
        <h3>{d.w.accounts} ({num(accounts.data?.length ?? 0)})</h3>
        <ul className="rows">
          {(accounts.data ?? []).map((a) => (
            <li key={a.id}>
              <details className="grow">
                <summary>{a.name}{a.aliases?.length ? ` (${a.aliases.join("، ")})` : ""}{a.location ? ` · ${a.location}` : ""}</summary>
                <DirForm kind="account" d={d} entry={{ id: a.id, name: a.name, aliases: a.aliases, location: a.location }} />
              </details>
            </li>
          ))}
        </ul>
        <details><summary>+ {d.w.addAccount}</summary><DirForm kind="account" d={d} /></details>
        <h3>{d.w.products} ({num(products.data?.length ?? 0)})</h3>
        <ul className="rows">
          {(products.data ?? []).map((p) => (
            <li key={p.id}>
              <details className="grow">
                <summary>{p.name}{p.aliases?.length ? ` (${p.aliases.join("، ")})` : ""}{p.active ? "" : ` · ${d.inactive}`}</summary>
                <DirForm kind="product" d={d} entry={{ id: p.id, name: p.name, aliases: p.aliases, active: p.active }} />
              </details>
            </li>
          ))}
        </ul>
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
        : entry && (
          <label>
            <input type="hidden" name="activeField" value="1" />
            <input type="checkbox" name="active" defaultChecked={entry.active} /> {d.w.activeProduct}
          </label>
        )}
      <button className="btn small">{entry ? d.w.save : d.w.create}</button>
    </AppForm>
  );
}

