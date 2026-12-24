import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { LANG_COOKIE, parseLang, t } from "@/lib/i18n";
import { currentMember, supabaseServer } from "@/lib/supabase/server";
import { NavLinks, type NavItem } from "@/components/nav-links";
import { PageSkeleton } from "@/components/skeleton";
import { AssistantBanner } from "@/components/assistant-status";
import { IconGlobe, IconLogout, IconTheme } from "@/components/icons";
import { loadAssistantHealth } from "@/lib/ai/status";
import { cycleTheme, logout, setLanguage } from "../actions";
import { THEME_COOKIE, parseTheme } from "@/lib/theme";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const jar = await cookies();
  const lang = parseLang(jar.get(LANG_COOKIE)?.value);
  const theme = parseTheme(jar.get(THEME_COOKIE)?.value);
  const d = t(lang);
  const member = await currentMember();
  if (!member) {
    const sb = await supabaseServer();
    const { data } = await sb.auth.getClaims();
    if (!data?.claims) redirect("/login");
    // Signed in but not an active member (deactivated): show nothing but a notice.
    return (
      <main className="login login-card">
        <p role="alert">{d.notMember}</p>
        <form action={logout}><button className="btn">{d.logout}</button></form>
      </main>
    );
  }
  const links: NavItem[] = [
    { href: "/chat", label: d.navChat, icon: "chat" },
    { href: "/work", label: d.navWork, icon: "work" },
    ...(member.role !== "employee" ? [{ href: "/dashboard", label: d.navDashboard, icon: "dashboard" as const }] : []),
    { href: "/knowledge", label: d.navKnowledge, icon: "knowledge" },
    ...(member.role === "admin" ? [{ href: "/admin", label: d.navAdmin, icon: "admin" as const }] : []),
  ];
  // Admins are told on every page when the assistant is down, with the real reason.
  const health = member.role === "admin" ? await loadAssistantHealth(await supabaseServer()) : null;
  const brand = (
    <span className="brand"><span className="brand-mark" aria-hidden>CB</span>{d.appName}</span>
  );
  const footer = (
    <>
      <form action={setLanguage}>
        <input type="hidden" name="lang" value={lang === "ar" ? "en" : "ar"} />
        <button aria-label={d.switchLang}><IconGlobe /><span className="label">{d.switchLang}</span></button>
      </form>
      <form action={cycleTheme}>
        <button data-testid="theme-switch" aria-label={d.theme[theme]}><IconTheme /><span className="label">{d.theme[theme]}</span></button>
      </form>
      <form action={logout}><button aria-label={d.logout}><IconLogout /><span className="label">{d.logout}</span></button></form>
    </>
  );
  return (
    <div className="shell">
      <aside className="rail">
        {brand}
        <NavLinks links={links} />
        <div className="rail-foot">
          <span className="muted who">{member.displayName}</span>
          {footer}
        </div>
      </aside>
      <div className="main">
        <header className="topbar">{brand}{footer}</header>
        {health && <AssistantBanner d={d} h={health} />}
        {children}
        <div className="nav-skeleton"><PageSkeleton inline /></div>
      </div>
    </div>
  );
}
