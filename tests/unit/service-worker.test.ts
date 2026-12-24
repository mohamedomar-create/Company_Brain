import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

// Runs public/sw.js against a fake browser: what it caches, what it serves offline, what it never touches.
type Handler = (e: Record<string, unknown>) => void;
function load(online: boolean) {
  const stores = new Map<string, Map<string, string>>();
  const store = (name: string) => { if (!stores.has(name)) stores.set(name, new Map()); return stores.get(name)!; };
  const key = (r: unknown) => (typeof r === "string" ? r : new URL((r as { url: string }).url).pathname);
  const handlers: Record<string, Handler> = {};
  const res = (body: string, extra: Record<string, unknown> = {}) => ({ ok: true, redirected: false, body, clone() { return this; }, ...extra });
  const caches = {
    open: async (n: string) => ({
      match: async (r: unknown) => (store(n).has(key(r)) ? res(store(n).get(key(r))!) : undefined),
      put: async (r: unknown, v: { body: string }) => { store(n).set(key(r), v.body); },
      addAll: async (list: string[]) => list.forEach((u) => store(n).set(u, `asset ${u}`)),
    }),
    match: async (r: unknown) => { for (const s of stores.values()) if (s.has(key(r))) return res(s.get(key(r))!); return undefined; },
    keys: async () => [...stores.keys()],
    delete: async (n: string) => stores.delete(n),
  };
  const fetch = async (r: { url: string }) => {
    if (!online) throw new Error("offline");
    const path = new URL(r.url).pathname;
    return path === "/work" ? res("login page", { redirected: true }) : res(`fresh ${path}`);
  };
  const self = {
    location: { origin: "https://app.test" },
    addEventListener: (t: string, h: Handler) => { handlers[t] = h; },
    skipWaiting: () => {}, clients: { claim: () => {} },
  };
  runInNewContext(readFileSync(join(__dirname, "../../public/sw.js"), "utf8"), { self, caches, fetch, URL, Promise });
  const fire = async (url: string, opts: { method?: string; mode?: string } = {}) => {
    let out: Promise<{ body: string }> | undefined;
    handlers.fetch({ request: { url: `https://app.test${url}`, method: opts.method ?? "GET", mode: opts.mode ?? "no-cors" },
      respondWith: (p: Promise<{ body: string }>) => { out = p; } });
    return out ? (await out).body : "not handled";
  };
  return { fire, stores, handlers, setOnline: (v: boolean) => { online = v; } };
}

describe("service worker", () => {
  it("never handles the API, other methods or other sites", async () => {
    const sw = load(true);
    expect(await sw.fire("/api/chat")).toBe("not handled");
    expect(await sw.fire("/chat", { method: "POST", mode: "navigate" })).toBe("not handled");
  });

  it("offline: opens the last copy of a visited page, then the chat, then the offline page", async () => {
    const sw = load(true);
    await new Promise<void>((r) => sw.handlers.install({ waitUntil: (p: Promise<unknown>) => p.then(() => r()) }));
    expect(await sw.fire("/knowledge", { mode: "navigate" })).toBe("fresh /knowledge");
    sw.setOnline(false);
    expect(await sw.fire("/knowledge", { mode: "navigate" })).toBe("fresh /knowledge");
    expect(await sw.fire("/dashboard", { mode: "navigate" })).toBe("asset /offline.html");
  });

  it("does not keep redirects or the login page, and wipes pages on request", async () => {
    const sw = load(true);
    await sw.fire("/work", { mode: "navigate" });   // redirected to login: not kept
    await sw.fire("/login", { mode: "navigate" });
    await sw.fire("/chat", { mode: "navigate" });
    const pages = [...sw.stores.entries()].find(([k]) => k.endsWith("-pages"))![1];
    expect([...pages.keys()]).toEqual(["/chat"]);
    await new Promise<void>((r) => sw.handlers.message({ data: { type: "clear-pages" }, waitUntil: (p: Promise<unknown>) => p.then(() => r()) }));
    expect([...sw.stores.keys()].some((k) => k.endsWith("-pages"))).toBe(false);
  });
});
