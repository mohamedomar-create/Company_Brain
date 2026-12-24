import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { LANG_COOKIE, parseLang } from "@/lib/i18n";
import { THEME_COOKIE, parseTheme } from "@/lib/theme";
import { missingConfig } from "@/lib/setup-check";
import { IBM_Plex_Sans_Arabic } from "next/font/google";
import "./globals.css";
import { ServiceWorker } from "@/components/sw-register";

// One family for Arabic and Latin: harmonious in mixed sentences ("١٠ أجهزة BiPAP"). Self-hosted at build time.
const plex = IBM_Plex_Sans_Arabic({
  subsets: ["arabic", "latin"], weight: ["400", "600"], display: "swap", variable: "--font-plex", preload: false,
});

export const metadata: Metadata = {
  title: "Company Brain",
  description: "Private company memory and follow-up assistant",
  icons: { icon: "/icon.svg", apple: "/apple-icon.png" },
  appleWebApp: { capable: true, title: "Brain", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width", initialScale: 1, colorScheme: "light dark",
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#0d5c61" }, { media: "(prefers-color-scheme: dark)", color: "#0e1514" }],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const jar = await cookies();
  const lang = parseLang(jar.get(LANG_COOKIE)?.value);
  const theme = parseTheme(jar.get(THEME_COOKIE)?.value);
  const missing = missingConfig();
  return (
    <html lang={lang} dir={lang === "ar" ? "rtl" : "ltr"} className={plex.variable} data-theme={theme === "system" ? undefined : theme}>
      <body>{missing.length > 0 ? <SetupNeeded missing={missing} /> : children}<ServiceWorker /></body>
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
