import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { LANG_COOKIE, parseLang } from "@/lib/i18n";
import { missingConfig } from "@/lib/setup-check";
import "./globals.css";

export const metadata: Metadata = {
  title: "Company Brain",
  description: "Private company memory and follow-up assistant",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0f5257" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const lang = parseLang((await cookies()).get(LANG_COOKIE)?.value);
  const missing = missingConfig();
  return (
    <html lang={lang} dir={lang === "ar" ? "rtl" : "ltr"}>
      <body>{missing.length > 0 ? <SetupNeeded missing={missing} /> : children}</body>
    </html>
  );
}

/** Shown instead of a crash when the deployment is missing required settings (names only, never values). */
function SetupNeeded({ missing }: { missing: string[] }) {
  return (
    <main className="login" role="alert">
      <h1>Company Brain</h1>
      <p>التطبيق محتاج إعدادات قبل ما يشتغل. ضيف المتغيرات دي في إعدادات الاستضافة وبعدين اعمل إعادة نشر:</p>
      <p dir="ltr">Setup needed: add these environment variables to the deployment, then redeploy:</p>
      <ul dir="ltr">{missing.map((m) => <li key={m}><code>{m}</code></li>)}</ul>
      <p dir="ltr" className="muted">Vercel → Project → Settings → Environment Variables → then Deployments → Redeploy. See README.</p>
    </main>
  );
}
