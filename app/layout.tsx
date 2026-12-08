import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { LANG_COOKIE, parseLang } from "@/lib/i18n";
import "./globals.css";

export const metadata: Metadata = {
  title: "Company Brain",
  description: "Private company memory and follow-up assistant",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0f5257" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const lang = parseLang((await cookies()).get(LANG_COOKIE)?.value);
  return (
    <html lang={lang} dir={lang === "ar" ? "rtl" : "ltr"}>
      <body>{children}</body>
    </html>
  );
}
