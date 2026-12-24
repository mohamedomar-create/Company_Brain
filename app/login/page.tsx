import { cookies } from "next/headers";
import { LANG_COOKIE, parseLang, t } from "@/lib/i18n";
import { LoginForm } from "./login-form";
import { setLanguage } from "../actions";
import { ServiceWorker } from "@/components/sw-register";

export default async function LoginPage() {
  const lang = parseLang((await cookies()).get(LANG_COOKIE)?.value);
  const d = t(lang);
  return (
    <main className="login login-card">
      <form action={setLanguage} className="end">
        <input type="hidden" name="lang" value={lang === "ar" ? "en" : "ar"} />
        <button className="btn ghost small">{d.switchLang}</button>
      </form>
      <h1 className="brand p0"><span className="brand-mark" aria-hidden>CB</span>{d.appName}</h1>
      <LoginForm d={d} />
      {/* A shared phone: the next person never sees the last person's saved pages. */}
      <ServiceWorker clearPages />
    </main>
  );
}
