"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { Dict } from "@/lib/i18n";
import { fmtDate, fmtMoney as money, fmtNumber, localDigits } from "@/lib/format";

type Card = {
  type: string; id?: string; title?: string; reason?: string; date?: string;
  kind?: string; status?: string; verification?: string;
  // work cards
  description?: string; quantity?: number | null; value?: number | null; currency?: string | null; stage?: string;
  due_on?: string | null; pending_id?: string; options?: { value: string; label: string }[];
};
type Choice = { pendingId: string; value: string };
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
type Local = ChatMessage & { local?: "sending" | "unsent"; choice?: Choice };
type Pending = { clientKey: string; text: string; choice?: Choice };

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
        setMessages((prev) => [...prev, ...stillPending.map((p) => localUser(p.clientKey, p.text, "unsent", p.choice))]);
      }
    };
    const id = setTimeout(restore, 0); // localStorage is browser-only: restore after hydration
    return () => clearTimeout(id);
  }, [initial]);

  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [messages]);

  async function deliver(clientKey: string, body: string, choice?: Choice) {
    writePending([...readPending().filter((p) => p.clientKey !== clientKey), { clientKey, text: body, choice }]);
    setMessages((prev) => upsertUser(prev, localUser(clientKey, body, "sending", choice)));
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientKey, text: body, choice }),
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
  // Only the newest question's buttons are live; older questions were replaced or answered.
  const liveChoice = [...messages].reverse().find((m) => m.author === "brain")?.meta?.cards?.find((c) => c.type === "choice");
  const fmtDay = (iso: string) => fmtDate(iso, d.lang, { weekday: true });
  const fmtMoney = (v: number, c: string) => money(v, c, d.lang);
  // The Brain's words in the member's digits; what the member typed stays as typed.
  const shown = (m: Local) => (m.author === "user" ? m.content : localDigits(m.content, d.lang));

  return (
    <section className="chat">
      <div className="messages" aria-live="polite">
        {messages.length === 0 && (
          <div className="welcome">
            <h1>{d.welcomeTitle}</h1>
            <p>{d.welcomeText}</p>
            <div className="examples">
              {d.examples.map((x) => (
                <button key={x.title} type="button" onClick={() => { setText(x.text); inputRef.current?.focus(); }}>
                  <b>{x.title}</b><span>{x.text}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.client_key + m.id} className={`bubble ${m.author === "user" ? "mine" : "brain"}`} dir="auto"
            data-testid={`msg-${m.author}`}>
            {shown(m)}
            {m.meta?.cards?.filter((c) => c.type === "knowledge_draft").map((c) => (
              <div key={c.id} className="card">
                📝 {c.status === "published" ? d.kStatus.published : d.draftSaved}:{" "}
                <Link href={`/knowledge?item=${c.id}`}><b dir="auto">{c.title}</b></Link>
              </div>
            ))}
            {m.meta?.cards?.some((c) => c.type === "knowledge_source") && (
              <div className="sources" data-testid="sources">
                <span className="muted">{d.kSources}</span>
                {m.meta.cards.filter((c) => c.type === "knowledge_source").map((c) => (
                  <Link key={c.id} className="card source" href={`/knowledge?item=${c.id}`}>
                    <b dir="auto">{c.title}</b>
                    <span className="muted">
                      {" "}{[c.date ? fmtDate(c.date, d.lang) : "",
                        c.status === "draft" ? d.kStatus.draft : "",
                        c.status === "published" ? d.kVerification[c.verification === "verified" ? "verified" : "unverified"] : ""]
                        .filter(Boolean).join(d.sep)}
                    </span>
                  </Link>
                ))}
              </div>
            )}
            {m.meta?.cards?.filter((c) => c.type === "opportunity").map((c) => (
              <Link key={c.id} href="/work?tab=opps" className="card work" data-testid="opp-card">
                💼 <b dir="auto">{c.title}</b>{d.sep}{localDigits(c.description ?? "", d.lang)}
                <span className="muted">
                  {c.quantity ? `${d.sep}${d.w.quantity} ${fmtNumber(c.quantity, d.lang)}` : ""}
                  {c.value != null && c.currency ? `${d.sep}${fmtMoney(c.value, c.currency)}` : ""}
                  {c.stage ? `${d.sep}${d.w.stage[c.stage as keyof typeof d.w.stage] ?? c.stage}` : ""}
                </span>
              </Link>
            ))}
            {m.meta?.cards?.filter((c) => c.type === "task").map((c) => (
              <Link key={c.id} href="/work#tasks" className="card work" data-testid="task-card">
                ✅ <b dir="auto">{c.title}</b>
                <span className="muted">{d.sep}{c.due_on ? fmtDay(c.due_on) : d.w.noDue}</span>
              </Link>
            ))}
            {m.meta?.cards?.filter((c) => c.type === "choice").map((c) => (
              <div key={c.pending_id} className="choices" data-testid="choices">
                {c.options?.map((o) => (
                  <button key={o.value} className="btn ghost small" disabled={c !== liveChoice}
                    onClick={() => deliver(crypto.randomUUID(), o.label, { pendingId: c.pending_id!, value: o.value })}>
                    {o.label}
                  </button>
                ))}
              </div>
            ))}
            {m.author === "user" && m.local === "sending" && <span className="state">{d.sending}</span>}
            {m.author === "user" && !m.local && m.status === "processing" && <span className="state">{d.processing}</span>}
            {lastUserFailed(m) && (
              <span className="state error">
                {d.failed}{d.sep}
                <button className="btn ghost small" onClick={() => deliver(m.client_key, m.content, m.choice)}>{d.retry}</button>
              </span>
            )}
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <div className="dock">
        <div className="quick">
          <button className="btn ghost small" onClick={() => deliver(crypto.randomUUID(), d.qaTasks)}>{d.qaTasks}</button>
          <button className="btn ghost small" onClick={() => deliver(crypto.randomUUID(), d.qaOpps)}>{d.qaOpps}</button>
          <button className="btn ghost small" onClick={() => { setText(d.qaNotePrefill); inputRef.current?.focus(); }}>{d.qaNote}</button>
          <button className="btn ghost small" onClick={() => deliver(crypto.randomUUID(), d.qaHelp)}>{d.qaHelp}</button>
        </div>
        <form className="composer" onSubmit={submit}>
          <label className="visually-hidden" htmlFor="composer">{d.chatPlaceholder}</label>
          <textarea id="composer" ref={inputRef} rows={1} maxLength={4000} dir="auto"
            placeholder={d.chatPlaceholder} value={text} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              // Enter sends, Shift+Enter is a new line (item 10). Not while an Arabic/IME word is still being composed.
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
            }} />
          <button className="btn" disabled={!text.trim()}>{d.send}</button>
        </form>
      </div>
    </section>
  );
}

function localUser(clientKey: string, content: string, local: Local["local"], choice?: Choice): Local {
  return {
    id: `local-${clientKey}`, author: "user", content, status: "processing", meta: {},
    client_key: clientKey, reply_to: null, created_at: new Date().toISOString(), local, choice,
  };
}

function upsertUser(list: Local[], msg: Local): Local[] {
  return list.some((m) => m.client_key === msg.client_key)
    ? list.map((m) => (m.client_key === msg.client_key ? { ...m, local: msg.local, choice: msg.choice ?? m.choice } : m))
    : [...list, msg];
}
