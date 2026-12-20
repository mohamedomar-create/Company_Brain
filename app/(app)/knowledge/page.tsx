import Form from "next/form";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { LANG_COOKIE, parseLang, t, type Dict } from "@/lib/i18n";
import { titleMismatch } from "@/lib/knowledge/consistency";
import { loadReviewQueue } from "@/lib/knowledge/review";
import { searchKnowledge } from "@/lib/knowledge/search";
import type { KnowledgeHit } from "@/lib/knowledge/types";
import { currentMember, supabaseServer, type Member } from "@/lib/supabase/server";
import { ConfirmButton } from "@/components/confirm-button";
import { CorrectForm } from "./correct-form";
import { reviewKnowledge, type KnowledgeError } from "./actions";
import { fmtDate as formatDate, fmtNumber, localDigits } from "@/lib/format";

type Item = {
  id: string; title: string; content: string; kind: keyof Dict["kKind"]; status: keyof Dict["kStatus"];
  verification: keyof Dict["kVerification"]; author_id: string; observed_at: string; updated_at: string;
  supersedes_id: string | null;
};
type Sb = Awaited<ReturnType<typeof supabaseServer>>;
const COLS = "id, title, content, kind, status, verification, author_id, observed_at, updated_at, supersedes_id";
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;

export default async function KnowledgePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const member = await currentMember();
  if (!member) redirect("/login");
  const lang = parseLang((await cookies()).get(LANG_COOKIE)?.value);
  const d = t(lang);
  const sp = await searchParams;
  const sb = await supabaseServer();
  const itemId = one(sp.item);
  const q = one(sp.q);
  const showItem = !!itemId && /^[0-9a-f-]{36}$/i.test(itemId);
  // List data is loaded here (not in an async child) so the page renders in one pass.
  const list = showItem ? null : await loadList(sb, member, q);

  return (
    <main className="page"><div className="page-inner">
      <h1>{d.kTitle}</h1>
      <Form action="/knowledge" className="search-row">
        <label className="visually-hidden" htmlFor="kq">{d.kSearch}</label>
        <input id="kq" className="input" name="q" defaultValue={one(sp.q)} placeholder={d.kSearch} maxLength={500} dir="auto" />
        <button className="btn">{d.kSearchBtn}</button>
      </Form>
      {showItem
        ? <Detail sb={sb} d={d} lang={lang} member={member} id={itemId!} error={one(sp.error) as KnowledgeError | undefined} />
        : <List d={d} lang={lang} data={list!} />}
    </div></main>
  );
}

const fmtDate = (iso: string, lang: string) => formatDate(iso, lang === "en" ? "en" : "ar", { year: true });

function Badges({ d, it }: {
  d: Dict; it: Pick<Item, "kind" | "status" | "verification"> & { corrected?: boolean; title?: string; content?: string };
}) {
  const mismatch = it.title && it.content ? titleMismatch(it.title, it.content).length > 0 : false;
  return (
    <span className="badges">
      <span className="badge">{d.kKind[it.kind]}</span>
      <span className={`badge ${it.status}`}>{d.kStatus[it.status]}</span>
      {it.status === "published" && <span className={`badge ${it.verification}`}>{d.kVerification[it.verification]}</span>}
      {it.corrected && <span className="badge">{d.kCorrected}</span>}
      {mismatch && <span className="badge warn" data-testid="mismatch">{d.kMismatchBadge}</span>}
    </span>
  );
}

type ListData = { hits: KnowledgeHit[] | null; review: Item[]; recent: Item[] };

async function loadList(sb: Sb, member: Member, q?: string): Promise<ListData> {
  if (q) return { hits: (await searchKnowledge(sb, q)) ?? [], review: [], recent: [] };
  // RLS returns only what this member may see. Awaiting review uses the one shared definition (same as the dashboard).
  const [{ data }, review] = await Promise.all([
    sb.from("knowledge_items").select(COLS).eq("status", "published").order("updated_at", { ascending: false }).limit(50),
    loadReviewQueue<Item>(sb),
  ]);
  const isAdmin = member.role === "admin";
  const mine = review.filter((i) => i.author_id === member.userId);
  const published = ((data ?? []) as Item[]).filter((i) => i.status === "published");
  return {
    hits: null,
    review: isAdmin ? review : [],
    // Non-admins see their own drafts with the latest published notes.
    recent: [...(isAdmin ? [] : mine), ...published].slice(0, 50),
  };
}

function List({ d, lang, data }: { d: Dict; lang: string; data: ListData }) {
  if (data.hits) {
    const hits = data.hits;
    return (
      <section className="panel">
        <h2>{d.kResults}</h2>
        {hits.length === 0 ? <p className="muted">{d.kNone}</p> : (
          <ul className="rows">
            {hits.map((h) => (
              <li key={h.id}>
                <Link className="grow" href={`/knowledge?item=${h.id}`}><b dir="auto">{localDigits(h.title, d.lang)}</b></Link>
                <Badges d={d} it={h} />
                <span className="muted">{fmtDate(h.observed_at, lang)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  }
  const { review, recent } = data;
  const rows = (list: Item[]) => (
    <ul className="rows">
      {list.map((i) => (
        <li key={i.id}>
          <Link className="grow" href={`/knowledge?item=${i.id}`}><b dir="auto">{localDigits(i.title, d.lang)}</b></Link>
          <Badges d={d} it={{ ...i, corrected: !!i.supersedes_id }} />
          <span className="muted">{fmtDate(i.observed_at, lang)}</span>
        </li>
      ))}
    </ul>
  );
  return (
    <>
      {review.length > 0 && (
        <section className="panel">
          <h2>{d.kReview} <span className="count" data-testid="review-count">{fmtNumber(review.length, d.lang)}</span></h2>
          {rows(review)}
        </section>
      )}
      <section className="panel">
        <h2>{d.kRecent}</h2>
        {recent.length === 0 ? <p className="muted">{d.kEmpty}</p> : rows(recent)}
      </section>
    </>
  );
}

async function Detail({ sb, d, lang, member, id, error }: {
  sb: Sb; d: Dict; lang: string; member: Member; id: string; error?: KnowledgeError;
}) {
  const { data } = await sb.from("knowledge_items").select(COLS).eq("id", id).maybeSingle();
  const item = data as Item | null;
  if (!item) return <section className="panel"><p>{d.kErrors.not_found}</p><Link href="/knowledge">{d.kBack}</Link></section>;

  const [history, author, newer] = await Promise.all([
    sb.rpc("knowledge_history", { p_id: id }),
    sb.from("memberships").select("display_name").eq("user_id", item.author_id).maybeSingle(),
    item.status === "superseded"
      ? sb.from("knowledge_items").select("id").eq("supersedes_id", id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const versions = (history.data ?? []) as { id: string; title: string; content: string; status: Item["status"]; created_at: string }[];
  const isAdmin = member.role === "admin";
  const isAuthor = item.author_id === member.userId;
  const current = item.status === "draft" || item.status === "published";
  const canCorrect = current && (isAdmin || (isAuthor && item.status === "draft"));

  const actions: (keyof Dict["kActions"])[] = [];
  if (isAdmin && item.status === "draft") actions.push(item.kind === "policy_draft" ? "approve_policy" : "publish");
  if (isAdmin && item.status === "published") actions.push(item.verification === "verified" ? "unverify" : "verify");
  if (current && (isAdmin || (isAuthor && item.status === "draft"))) actions.push("archive");
  if (isAdmin && item.status === "archived") actions.push("restore");

  return (
    <>
      <p><Link href="/knowledge" data-testid="back-link"><span aria-hidden>{d.lang === "ar" ? "→" : "←"}</span> {d.kBack}</Link></p>
      <section className="panel">
        {item.status === "superseded" && (
          <p role="status" className="notice">
            {d.kSuperseded}{" "}
            {newer.data && <Link href={`/knowledge?item=${(newer.data as { id: string }).id}`}>{d.kSeeCurrent}</Link>}
          </p>
        )}
        <h2 dir="auto">{localDigits(item.title, d.lang)}</h2>
        <Badges d={d} it={{ ...item, corrected: !!item.supersedes_id }} />
        <p className="content" dir="auto">{localDigits(item.content, d.lang)}</p>
        {current && titleMismatch(item.title, item.content).length > 0 && (
          <p role="status" className="notice">{d.kMismatch.replace("{nums}", titleMismatch(item.title, item.content).join("، "))}</p>
        )}
        <p className="muted">
          {d.kBy}: {(author.data as { display_name: string } | null)?.display_name ?? "—"}{d.sep}{fmtDate(item.observed_at, lang)}
        </p>
        {error && <p className="error" role="alert">{d.kErrors[error] ?? d.kErrors.failed}</p>}
        {actions.length > 0 && (
          <div className="actions" data-testid="knowledge-actions">
            {actions.map((a) => (
              <form key={a} action={reviewKnowledge}>
                <input type="hidden" name="id" value={item.id} />
                {a === "archive"
                  ? <ConfirmButton label={d.kActions.archive} confirmText={d.kConfirmArchive} name="action" value={a} cancelLabel={d.ui.confirmNo} />
                  : <button className="btn small" name="action" value={a}>{d.kActions[a]}</button>}
              </form>
            ))}
          </div>
        )}
      </section>

      {canCorrect && (
        <section className="panel">
          <h2>{d.kCorrect}</h2>
          <CorrectForm d={d} id={item.id} content={item.content} policy={item.kind === "policy"} />
        </section>
      )}

      {versions.length > 1 && (
        <section className="panel">
          <h2>{d.kHistory}</h2>
          <ol className="rows">
            {versions.map((v, i) => (
              <li key={v.id}>
                <span className="grow" dir="auto">
                  {v.id === id ? <b dir="auto">{localDigits(v.title, d.lang)}</b> : <Link href={`/knowledge?item=${v.id}`} dir="auto">{localDigits(v.title, d.lang)}</Link>}
                  <br /><span className="muted" dir="auto">{v.content.length > 200 ? v.content.slice(0, 199) + "…" : v.content}</span>
                </span>
                <span className="muted">{fmtDate(v.created_at, lang)}{d.sep}{i === 0 && v.status !== "superseded" ? d.kCurrent : d.kStatus[v.status]}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}
