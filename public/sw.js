/* Company Brain service worker (Phase 4).
 * - Pages: network first; when offline, the last copy of the page this device opened, else /chat, else /offline.html.
 * - Built assets (/_next/static): cache first (their names change with every build).
 * - Never cached: /api (chat messages, undo), anything not GET, other sites, redirects and errors.
 * - The page cache is wiped when the login page opens, so the next person on a shared phone never sees it.
 * Messages typed offline are kept by the chat itself (localStorage) and sent when the connection is back.
 */
const VERSION = "cb-v1";
const SHELL = `${VERSION}-shell`;
const PAGES = `${VERSION}-pages`;
const STATIC = `${VERSION}-static`;

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(["/offline.html", "/icon.svg"])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (e) => {
  if (e.data && e.data.type === "clear-pages") e.waitUntil(caches.delete(PAGES));
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  if (url.pathname.startsWith("/_next/static/")) {
    e.respondWith(caches.open(STATIC).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) c.put(req, res.clone());
      return res;
    }));
    return;
  }

  if (req.mode === "navigate") {
    e.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok && !res.redirected && url.pathname !== "/login") {
          const c = await caches.open(PAGES);
          await c.put(url.pathname, res.clone());
        }
        return res;
      } catch {
        const c = await caches.open(PAGES);
        return (await c.match(url.pathname)) || (await c.match("/chat")) || (await caches.match("/offline.html"));
      }
    })());
  }
});
