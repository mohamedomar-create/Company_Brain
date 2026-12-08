import { cookies } from "next/headers";
import { LANG_COOKIE, parseLang, t } from "@/lib/i18n";
import { LoginForm } from "./login-form";
import { setLanguage } from "../actions";

export default async function LoginPage() {
  const lang = parseLang((await cookies()).get(LANG_COOKIE)?.value);
  const d = t(lang);
  return (
    <main className="login">
      <form action={setLanguage} style={{ justifySelf: "end" }}>
        <input type="hidden" name="lang" value={lang === "ar" ? "en" : "ar"} />
        <button className="btn ghost small">{d.switchLang}</button>
      </form>
      <h1>{d.appName}</h1>
      <LoginForm d={d} />
    </main>
  );
}
