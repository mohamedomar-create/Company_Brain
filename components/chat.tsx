"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Dict } from "@/lib/i18n";
import { cairoDate, fmtDate, fmtMoney as money, fmtNumber, fmtTime, localDigits } from "@/lib/format";
import { editHref, quickChips, type ChipKey } from "@/lib/chat/ui";
import { noticeLines, type Notice } from "@/lib/chat/notice";
import { IconBook, IconBriefcase, IconCheck, IconChat, IconEdit, IconMic, IconSend, IconStop, IconUndo, IconWifiOff, IconWork } from "@/components/icons";

type Card = {
  type: string; id?: string; title?: string; reason?: string; date?: string; who?: string; undone?: boolean;
  kind?: string; status?: string; verification?: string;
  // work cards
  description?: string; quantity?: number | null; value?: number | null; currency?: string | null; stage?: string;
  due_on?: string | null; pending_id?: string; options?: { value: string; label: string }[]; created?: boolean;
  // request cards (Phase 5)
  amount?: number | null; promised_on?: string | null; account?: string | null;
};
type Choice = { pendingId: string; value: string };
export type ChatMessage = {
  id: string;
  author: "user" | "brain" | "system";
  content: string;
  status: "processing" | "done" | "failed";
  meta: { cards?: Card[]; retry?: boolean; notice?: Notice };
  client_key: string;
  reply_to: string | null;
  created_at: string;
};
type Local = ChatMessage & { local?: "sending" | "unsent"; choice?: Choice };
type Pending = { clientKey: string; text: string; choice?: Choice };
type UndoState = "busy" | "done" | "too_late" | "failed";

const PENDING_KEY = "cb_pending_messages";
const readPending = (): Pending[] => {
  try { return JSON.parse(localStorage.getItem(PENDING_KEY) ?? "[]"); } catch { return []; }
};
const writePending = (p: Pending[]) => localStorage.setItem(PENDING_KEY, JSON.stringify(p));
const MADE = new Set(["task", "opportunity", "knowledge_draft", "request"]);

// Connection state, read without a hydration mismatch (the server always says "online").
const onlineSubscribe = (cb: () => void) => {
  window.addEventListener("online", cb); window.addEventListener("offline", cb);
  return () => { window.removeEventListener("online", cb); window.removeEventListener("offline", cb); };
};
const noSubscribe = () => () => {};

// Speech to text (Web Speech API): Chrome, Edge, Safari. Hidden where the browser has none.
type Recognition = {
  lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null;
};
const speechCtor = (): (new () => Recognition) | undefined => {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};

export function Chat({ initial, d, aiDown, today }: { initial: ChatMessage[]; d: Dict; aiDown: boolean; today: string }) {
  const router = useRouter();
  const c = d.chat;
  const [messages, setMessages] = useState<Local[]>(initial);
  const [text, setText] = useState("");
  const [undo, setUndo] = useState<Record<string, UndoState>>({});
  const [accepted, setAccepted] = useState<Record<string, "busy" | "done" | "failed">>({});
  const [listening, setListening] = useState(false);
  const [micError, setMicError] = useState(false);
  const [restored, setRestored] = useState(0); // bumps when messages kept on the device are put back after a reload
  const online = useSyncExternalStore(onlineSubscribe, () => navigator.onLine, () => true);
  const canSpeak = useSyncExternalStore(noSubscribe, () => !!speechCtor(), () => false);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const recRef = useRef<Recognition | null>(null);
  const messagesRef = useRef(messages);
  useEffect(() => { messagesRef.current = messages; }, [messages]);

  // Messages typed before a reload/network loss that never reached the server: show them and keep them.
  useEffect(() => {
    const restore = () => {
      const known = new Set(initial.map((m) => m.client_key));
      const stillPending = readPending().filter((p) => !known.has(p.clientKey));
      writePending(stillPending);
      if (stillPending.length) {
        setMessages((prev) => [...prev, ...stillPending.map((p) => localUser(p.clientKey, p.text, "unsent", p.choice))]);
        setRestored((n) => n + 1); // online already? they are sent now, not left waiting for a tap
      }
    };
    const id = setTimeout(restore, 0); // localStorage is browser-only: restore after hydration
    return () => clearTimeout(id);
  }, [initial]);

  // New messages: keep the newest in view (the first paint is already at the bottom, see .messages).
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  const deliver = useCallback(async (clientKey: string, body: string, choice?: Choice) => {
    writePending([...readPending().filter((p) => p.clientKey !== clientKey), { clientKey, text: body, choice }]);
    if (!navigator.onLine) { // kept on the device; sent when the connection is back
      setMessages((prev) => upsertUser(prev, localUser(clientKey, body, "unsent", choice)));
      return;
    }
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
  }, [router]);

  // Back online: send what waited, in the order it was written.
  useEffect(() => {
    if (!online) return;
    const waiting = messagesRef.current.filter((m) => m.author === "user" && m.local === "unsent");
    void (async () => { for (const m of waiting) await deliver(m.client_key, m.content, m.choice); })();
  }, [online, deliver, restored]);

  function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (listening) recRef.current?.stop();
    const body = text.trim();
    if (!body) return;
    setText("");
    void deliver(crypto.randomUUID(), body);
    inputRef.current?.focus();
  }

  function toggleMic() {
    if (listening) { recRef.current?.stop(); return; }
    const Ctor = speechCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = d.lang === "ar" ? "ar-EG" : "en-US";
    rec.interimResults = true;
    rec.continuous = true;
    const before = text.trim();
    rec.onresult = (e) => {
      const said = Array.from(e.results, (r) => r[0]?.transcript ?? "").join(" ").replace(/\s+/g, " ").trim();
      setText(before ? `${before} ${said}` : said);
    };
    rec.onerror = (e) => { if (e.error === "not-allowed" || e.error === "service-not-allowed") setMicError(true); };
    rec.onend = () => { setListening(false); inputRef.current?.focus(); };
    recRef.current = rec;
    setMicError(false);
    setListening(true);
    rec.start();
  }

  async function undoItem(card: Card) {
    if (!card.id) return;
    const id = card.id;
    setUndo((u) => ({ ...u, [id]: "busy" }));
    try {
      const res = await fetch("/api/chat/undo", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: card.type, id }),
      });
      if (res.status === 401) { router.push("/login"); return; }
      const data = await res.json().catch(() => ({}));
      setUndo((u) => ({ ...u, [id]: res.ok ? "done" : data.error === "too_late" || data.error === "not_found" ? "too_late" : "failed" }));
    } catch {
      setUndo((u) => ({ ...u, [id]: "failed" }));
    }
  }

  // Phase 5: «قبلت» on a task someone sent you, right in the chat.
  async function acceptTask(id: string) {
    setAccepted((a) => ({ ...a, [id]: "busy" }));
    try {
      const res = await fetch("/api/chat/accept", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }),
      });
      if (res.status === 401) { router.push("/login"); return; }
      setAccepted((a) => ({ ...a, [id]: res.ok ? "done" : "failed" }));
    } catch {
      setAccepted((a) => ({ ...a, [id]: "failed" }));
    }
  }

  function chip(key: ChipKey, mode: "send" | "prefill") {
    const send: Partial<Record<ChipKey, string>> = { tasks: d.qaTasks, opps: d.qaOpps, help: d.qaHelp };
    const prefill: Partial<Record<ChipKey, string>> = { note: d.qaNotePrefill, newTask: c.taskPrefill, newOpp: c.oppPrefill };
    if (mode === "send" && send[key]) { void deliver(crypto.randomUUID(), send[key]!); return; }
    setText(prefill[key] ?? "");
    inputRef.current?.focus();
  }
  const chipLabel: Record<ChipKey, string> = {
    tasks: d.qaTasks, opps: d.qaOpps, note: d.qaNote, help: d.qaHelp, newTask: c.newTask, newOpp: c.newOpp,
  };

  // Only the newest question's buttons are live; older questions were replaced or answered.
  const lastBrain = [...messages].reverse().find((m) => m.author === "brain");
  const liveChoice = lastBrain?.meta?.cards?.find((x) => x.type === "choice");
  const chips = quickChips({ lastCards: (lastBrain?.meta?.cards ?? []).map((x) => x.type), online });
  const waiting = messages.filter((m) => m.author === "user" && m.local === "unsent").length;
  const fmtDay = (iso: string) => fmtDate(iso, d.lang, { weekday: true });
  const fmtMoney = (v: number, cur: string) => money(v, cur, d.lang);
  // The Brain's words in the member's digits; what the member typed stays as typed.
  const shown = (m: Local) => (m.author === "user" ? m.content : localDigits(m.content, d.lang));
  const dayLabel = (day: string) =>
    day === today ? c.today : day === yesterdayOf(today) ? c.yesterday : fmtDate(day, d.lang, { weekday: true, today });

  const userState = (m: Local) => {
    if (m.author !== "user") return null;
    if (m.local === "sending") return <span className="state">{d.sending}</span>;
    if (m.local === "unsent" && !online) return <span className="state">{c.queued}</span>;
    if (m.local === "unsent" || m.status === "failed") {
      return (
        <span className="state error">
          {d.failed}{d.sep}
          <button className="btn ghost small" onClick={() => deliver(m.client_key, m.content, m.choice)}>{d.retry}</button>
        </span>
      );
    }
    if (m.status === "processing") return <span className="state">{d.processing}</span>;
    return null;
  };

  const made = (card: Card) => {
    const id = card.id!;
    const st = card.undone ? "done" : undo[id];
    const Icon = card.type === "task" ? IconWork : card.type === "opportunity" ? IconBriefcase : card.type === "request" ? IconChat : IconBook;
    const rq = d.rq;
    const meta = card.type === "task"
      ? (card.due_on ? fmtDay(card.due_on) : d.w.noDue)
      : card.type === "request"
        ? [rq.kind[card.kind as keyof typeof rq.kind] ?? "", card.account ?? "",
          card.amount != null && card.currency ? fmtMoney(card.amount, card.currency) : "",
          card.promised_on ? fmtDay(card.promised_on) : "",
          rq.status[card.status as keyof typeof rq.status] ?? ""].filter(Boolean).join(d.sep)
      : card.type === "opportunity"
        ? [localDigits(card.description ?? "", d.lang),
          card.quantity ? `${d.w.quantity} ${fmtNumber(card.quantity, d.lang)}` : "",
          card.value != null && card.currency ? fmtMoney(card.value, card.currency) : "",
          card.stage ? d.w.stage[card.stage as keyof typeof d.w.stage] ?? card.stage : ""].filter(Boolean).join(d.sep)
        : card.status === "published" ? d.kStatus.published : d.draftSaved;
    const testid = card.type === "task" ? "task-card" : card.type === "opportunity" ? "opp-card" : card.type === "request" ? "req-card" : "note-card";
    const acc = accepted[id];
    const canAccept = card.type === "task" && !card.created && card.status === "pending_ack";
    return (
      <div key={id} className={`card made${st === "done" ? " undone" : ""}`} data-testid={testid}>
        <span className="made-icon" aria-hidden><Icon /></span>
        {/* Only something this message just made is "new" and can be undone; a listed task is just shown. */}
        {card.created && <span className="made-meta">{c.made[card.type as keyof typeof c.made]}</span>}
        <span>
          <Link className="made-title" href={editHref(card.type, id)}><bdi dir="auto">{card.title}</bdi></Link>
          {meta && <span className="made-meta block">{meta}</span>}
        </span>
        <div className="made-acts">
          {canAccept && acc === "done" ? <span className="badge verified" data-testid="accepted">{c.acceptedState}</span>
            : canAccept ? (
              <button type="button" className="btn small" disabled={acc === "busy"} onClick={() => acceptTask(id)} data-testid="chat-accept">
                <IconCheck />{c.accept}
              </button>
            ) : null}
          {acc === "failed" && <span className="made-meta error" role="status">{c.acceptFailed}</span>}
          {!card.created ? (
            <Link className="btn ghost small" href={editHref(card.type, id)}>{c.open}</Link>
          ) : st === "done" ? <span className="badge archived" data-testid="undone">{c.undone}</span> : (
            <>
              {st !== "too_late" && (
                <button type="button" className="btn ghost small" disabled={st === "busy"} onClick={() => undoItem(card)} data-testid="chat-undo">
                  <IconUndo />{c.undo}
                </button>
              )}
              <Link className="btn ghost small" href={editHref(card.type, id)}><IconEdit />{c.edit}</Link>
            </>
          )}
          {st === "too_late" && <span className="made-meta" role="status">{c.undoTooLate}</span>}
          {st === "failed" && <span className="made-meta error" role="status">{c.undoFailed}</span>}
        </div>
      </div>
    );
  };

  // A system notice speaks the member's language from its stored facts; anything else shows its text.
  const noticeOf = (m: Local) => {
    const lines = m.author === "system" && m.meta?.notice ? noticeLines(m.meta.notice, d) : null;
    if (!lines) return null;
    const [head, ...rest] = lines;
    return (
      <span className="chat-notice" data-testid={`notice-${m.meta.notice!.kind}`}>
        <b>{head}</b>
        {rest.length > 0 && <ul>{rest.map((l) => <li key={l}>{l}</li>)}</ul>}
      </span>
    );
  };

  const badge = (x: Card) => x.status === "draft"
    ? <span className="badge draft">{d.kStatus.draft}</span>
    : x.verification === "verified"
      ? <span className="badge verified">{d.kVerification.verified}</span>
      : <span className="badge published">{d.kVerification.unverified}</span>;

  return (
    <section className="chat">
      {!online && (
        <div className="offline" role="status" data-testid="offline-banner">
          <IconWifiOff /><b>{c.offline}</b><span>{c.offlineWorks}</span>
          {waiting > 0 && <span className="badge draft">{localDigits(c.waiting.replace("{n}", String(waiting)), d.lang)}</span>}
        </div>
      )}
      {online && aiDown && (
        <div className="offline" role="status" data-testid="ai-down-banner">
          <b>{c.aiDown}</b><span>{c.aiDownWorks}</span>
        </div>
      )}
      {/* column-reverse keeps the newest message in view from the first paint, before any script runs */}
      <div className="messages" aria-live="polite"><div className="messages-in">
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
        {messages.map((m, i) => {
          const day = cairoDate(m.created_at);
          const sep = i === 0 || cairoDate(messages[i - 1].created_at) !== day
            ? <div className="day-sep" role="separator">{dayLabel(day)}</div> : null;
          const cards = m.meta?.cards ?? [];
          const sources = cards.filter((x) => x.type === "knowledge_source");
          return (
            <Fragment key={m.client_key + m.id}>
              {sep}
              <div className={`bubble ${m.author === "user" ? "mine" : m.author === "system" ? "system" : "brain"}`} dir="auto"
                data-testid={`msg-${m.author}`}>
                {noticeOf(m) ?? shown(m)}
                {sources.length > 0 && (
                  <div className="sources" data-testid="sources">
                    {sources.map((x) => (
                      <Link key={x.id} className="card src-card" href={`/knowledge?item=${x.id}`}>
                        <span className="src-title"><bdi dir="auto">{x.title}</bdi></span>
                        <span className="src-meta">
                          {badge(x)}
                          {x.date && <span>{fmtDate(x.date, d.lang, { today })}</span>}
                          {x.who && <bdi dir="auto">{c.by.replace("{name}", x.who)}</bdi>}
                        </span>
                      </Link>
                    ))}
                  </div>
                )}
                {cards.filter((x) => MADE.has(x.type) && x.id).map(made)}
                {cards.filter((x) => x.type === "choice").map((x) => (
                  <div key={x.pending_id} className="choices" data-testid="choices">
                    {x.options?.map((o) => (
                      <button key={o.value} className="btn ghost small" disabled={x !== liveChoice}
                        onClick={() => deliver(crypto.randomUUID(), o.label, { pendingId: x.pending_id!, value: o.value })}>
                        {o.label}
                      </button>
                    ))}
                  </div>
                ))}
                {userState(m)}
                {!m.local && <time className="time" dateTime={m.created_at}>{fmtTime(m.created_at, d.lang)}</time>}
              </div>
            </Fragment>
          );
        })}
        <div ref={endRef} />
      </div></div>
      <div className="dock">
        <div className="chips" data-testid="quick-chips">
          {chips.map((x) => (
            <button key={x.key} type="button" className="chip" onClick={() => chip(x.key, x.mode)}>{chipLabel[x.key]}</button>
          ))}
        </div>
        {listening && <p className="listening" role="status">{c.listening}</p>}
        {micError && <p className="listening" role="alert">{c.micDenied}</p>}
        <form className="composer" onSubmit={submit}>
          <label className="visually-hidden" htmlFor="composer">{d.chatPlaceholder}</label>
          <textarea id="composer" ref={inputRef} rows={1} maxLength={4000} dir="auto"
            placeholder={d.chatPlaceholder} value={text} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              // Enter sends, Shift+Enter is a new line (item 10). Not while an Arabic/IME word is still being composed.
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
            }} />
          {canSpeak && (listening || !text.trim()) ? (
            <button type="button" className="btn icon mic" aria-pressed={listening} onClick={toggleMic}
              aria-label={listening ? c.micStop : c.mic} title={listening ? c.micStop : c.mic} data-testid="mic">
              {listening ? <IconStop /> : <IconMic />}
            </button>
          ) : (
            <button className="btn icon" disabled={!text.trim()} aria-label={d.send} title={d.send}><IconSend /></button>
          )}
        </form>
      </div>
    </section>
  );
}

function yesterdayOf(day: string): string {
  const t = new Date(`${day}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() - 1);
  return t.toISOString().slice(0, 10);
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
