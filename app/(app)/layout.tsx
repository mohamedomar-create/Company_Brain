import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { LANG_COOKIE, parseLang, t } from "@/lib/i18n";
import { currentMember, supabaseServer } from "@/lib/supabase/server";
import { NavLinks } from "@/components/nav-links";
import { logout, setLanguage } from "../actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const lang = parseLang((await cookies()).get(LANG_COOKIE)?.value);
  const d = t(lang);
  const member = await currentMember();
  if (!member) {
    const sb = await supabaseServer();
    const { data } = await sb.auth.getClaims();
    if (!data?.claims) redirect("/login");
    // Signed in but not an active member (deactivated): show nothing but a notice.
    return (
      <main className="login">
        <p role="alert">{d.notMember}</p>
        <form action={logout}><button className="btn">{d.logout}</button></form>
      </main>
    );
  }
  return (
    <div className="shell">
      <header className="topbar">
        <span className="title">{d.appName}</span>
        <NavLinks links={[
          { href: "/chat", label: d.navChat },
          { href: "/work", label: d.navWork },
          { href: "/knowledge", label: d.navKnowledge },
          ...(member.role !== "employee" ? [{ href: "/manage", label: d.navManage }] : []),
          ...(member.role === "admin" ? [{ href: "/admin", label: d.navAdmin }] : []),
        ]} />
        <form action={setLanguage}>
          <input type="hidden" name="lang" value={lang === "ar" ? "en" : "ar"} />
          <button>{d.switchLang}</button>
        </form>
        <form action={logout}><button>{d.logout}</button></form>
      </header>
      {children}
    </div>
  );
}
