"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { Dict } from "@/lib/i18n";

type Card = {
  type: string; id?: string; title?: string; reason?: string; date?: string;
  kind?: string; status?: string; verification?: string;
};
export type ChatMessage = {
  id: string;
  author: "user" | "brain" | "system";
  content: string;
  status: "processing" | "done" | "failed";
  meta: { cards?: Card[]; retry?: boolean };
  client_key: string;
  reply_to: string | null;
  created_at: string;
};
type Local = ChatMessage & { local?: "sending" | "unsent" };
type Pending = { clientKey: string; text: string };

const PENDING_KEY = "cb_pending_messages";
const readPending = (): Pending[] => {
  try { return JSON.parse(localStorage.getItem(PENDING_KEY) ?? "[]"); } catch { return []; }
};
const writePending = (p: Pending[]) => localStorage.setItem(PENDING_KEY, JSON.stringify(p));

export function Chat({ initial, d }: { initial: ChatMessage[]; d: Dict }) {
  const router = useRouter();
  const [messages, setMessages] = useState<Local[]>(initial);
  const [text, setText] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Messages typed before a reload/network loss that never reached the server: show them with Retry.
  useEffect(() => {
    const restore = () => {
      const known = new Set(initial.map((m) => m.client_key));
      const stillPending = readPending().filter((p) => !known.has(p.clientKey));
      writePending(stillPending);
      if (stillPending.length) {
        setMessages((prev) => [...prev, ...stillPending.map((p) => localUser(p.clientKey, p.text, "unsent"))]);
      }
    };
    const id = setTimeout(restore, 0); // localStorage is browser-only: restore after hydration
    return () => clearTimeout(id);
  }, [initial]);

  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [messages]);

  async function deliver(clientKey: string, body: string) {
    writePending([...readPending().filter((p) => p.clientKey !== clientKey), { clientKey, text: body }]);
    setMessages((prev) => upsertUser(prev, localUser(clientKey, body, "sending")));
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientKey, text: body }),
      });
      if (res.status === 401) { router.push("/login"); return; }
      const data = await res.json().catch(() => ({}));
      if (!res.ok && res.status !== 202) throw new Error(data.error ?? "failed");
      writePending(readPending().filter((p) => p.clientKey !== clientKey));
      setMessages((prev) => {
        const status: ChatMessage["status"] = res.status === 202 ? "processing" : data.status === "failed" ? "failed" : "done";
        let next = prev.map((m) => (m.client_key === clientKey
          ? { ...m, id: data.messageId ?? m.id, status, local: undefined } : m));
        if (data.reply) next = [...next.filter((m) => m.id !== data.reply.id), data.reply as ChatMessage];
        return next;
      });
    } catch {
      setMessages((prev) => prev.map((m) => (m.client_key === clientKey ? { ...m, local: "unsent" } : m)));
    }
  }

  function submit(e?: React.FormEvent) {
    e?.preventDefault();
    const body = text.trim();
    if (!body) return;
    setText("");
    void deliver(crypto.randomUUID(), body);
    inputRef.current?.focus();
  }

  const lastUserFailed = (m: Local) =>
    m.author === "user" && (m.local === "unsent" || m.status === "failed");

  return (
    <section className="chat">
      <div className="messages" aria-live="polite">
        {messages.length === 0 && <p className="empty">{d.emptyChat}</p>}
        {messages.map((m) => (
          <div key={m.client_key + m.id} className={`bubble ${m.author === "user" ? "mine" : "brain"}`}
            data-testid={`msg-${m.author}`}>
            {m.content}
            {m.meta?.cards?.filter((c) => c.type === "knowledge_draft").map((c) => (
              <div key={c.id} className="card">
                📝 {c.status === "published" ? d.kStatus.published : d.draftSaved}:{" "}
                <Link href={`/knowledge?item=${c.id}`}><b>{c.title}</b></Link>
              </div>
            ))}
            {m.meta?.cards?.some((c) => c.type === "knowledge_source") && (
              <div className="sources" data-testid="sources">
                <span className="muted">{d.kSources}</span>
                {m.meta.cards.filter((c) => c.type === "knowledge_source").map((c) => (
                  <Link key={c.id} className="card source" href={`/knowledge?item=${c.id}`}>
                    <b>{c.title}</b>
                    <span className="muted">
                      {" "}· {c.date}
                      {c.status === "draft" && ` · ${d.kStatus.draft}`}
                      {c.status === "published" && ` · ${d.kVerification[c.verification === "verified" ? "verified" : "unverified"]}`}
                    </span>
                  </Link>
                ))}
              </div>
            )}
            {m.author === "user" && m.local === "sending" && <span className="state">{d.sending}</span>}
            {m.author === "user" && !m.local && m.status === "processing" && <span className="state">{d.processing}</span>}
            {lastUserFailed(m) && (
              <span className="state error">
                {d.failed} ·{" "}
                <button className="btn ghost small" onClick={() => deliver(m.client_key, m.content)}>{d.retry}</button>
              </span>
            )}
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <div className="quick">
        <button className="btn ghost small" onClick={() => { setText(d.qaNotePrefill); inputRef.current?.focus(); }}>{d.qaNote}</button>
        <button className="btn ghost small" onClick={() => deliver(crypto.randomUUID(), d.qaTasks)}>{d.qaTasks}</button>
        <button className="btn ghost small" onClick={() => deliver(crypto.randomUUID(), d.qaOpps)}>{d.qaOpps}</button>
      </div>
      <form className="composer" onSubmit={submit}>
        <label className="visually-hidden" htmlFor="composer">{d.chatPlaceholder}</label>
        <textarea id="composer" ref={inputRef} className="input" rows={1} maxLength={4000} dir="auto"
          placeholder={d.chatPlaceholder} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) submit(); }} />
        <button className="btn" disabled={!text.trim()}>{d.send}</button>
      </form>
    </section>
  );
}

function localUser(clientKey: string, content: string, local: Local["local"]): Local {
  return {
    id: `local-${clientKey}`, author: "user", content, status: "processing", meta: {},
    client_key: clientKey, reply_to: null, created_at: new Date().toISOString(), local,
  };
}

function upsertUser(list: Local[], msg: Local): Local[] {
  return list.some((m) => m.client_key === msg.client_key)
    ? list.map((m) => (m.client_key === msg.client_key ? { ...m, local: msg.local } : m))
    : [...list, msg];
}
