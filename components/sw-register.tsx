"use client";
import { useEffect } from "react";

/** Registers the service worker (production builds only). On the login page it also wipes saved pages. */
export function ServiceWorker({ clearPages = false }: { clearPages?: boolean }) {
  useEffect(() => {
    if (!("serviceWorker" in navigator) || process.env.NODE_ENV !== "production") return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    if (clearPages) {
      navigator.serviceWorker.ready.then((r) => r.active?.postMessage({ type: "clear-pages" })).catch(() => {});
      caches.keys().then((ks) => ks.filter((k) => k.endsWith("-pages")).forEach((k) => caches.delete(k))).catch(() => {});
    }
  }, [clearPages]);
  return null;
}
