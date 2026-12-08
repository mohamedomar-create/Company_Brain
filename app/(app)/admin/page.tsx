import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { LANG_COOKIE, parseLang, t } from "@/lib/i18n";
import { currentMember, supabaseServer } from "@/lib/supabase/server";
import { InviteForm } from "./invite-form";
import { revokeInvitation, setMemberActive } from "./actions";

export default async function AdminPage() {
  const member = await currentMember();
  if (member?.role !== "admin") redirect("/chat");
  const lang = parseLang((await cookies()).get(LANG_COOKIE)?.value);
  const d = t(lang);
  const sb = await supabaseServer();

  const [members, invites, budget, usage] = await Promise.all([
    sb.from("memberships").select("user_id, display_name, role, department, active").order("display_name"),
    sb.from("invitations").select("id, email, display_name, role").is("accepted_at", null).is("revoked_at", null),
    sb.from("ai_budget").select("cap_egp, reserved_egp, spent_egp, month").order("month", { ascending: false }).limit(1).maybeSingle(),
    sb.from("ai_usage").select("status, month").order("created_at", { ascending: false }).limit(5000),
  ]);
  const month = budget.data?.month;
  const monthUsage = (usage.data ?? []).filter((u) => u.month === month);
  const roleLabel = { employee: d.roleEmployee, manager: d.roleManager, admin: d.roleAdmin } as const;
  const locale = lang === "ar" ? "ar-EG" : "en-US";
  const num = (n: number) => n.toLocaleString(locale);
  const egp = (n: number | string | undefined) =>
    `${Number(n ?? 0).toLocaleString(locale, { maximumFractionDigits: 2 })} EGP`;

  return (
    <main className="page">
      <h1>{d.adminTitle}</h1>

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
    </main>
  );
}
