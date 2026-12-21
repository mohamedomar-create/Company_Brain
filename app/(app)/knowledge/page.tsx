import Form from "next/form";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { LANG_COOKIE, parseLang, t, type Dict } from "@/lib/i18n";
import { titleMismatch } from "@/lib/knowledge/consistency";
import { filterReview, loadReviewQueue, needsRecheck, recheckCutoff, type ReviewFilter } from "@/lib/knowledge/review";
import { searchKnowledge } from "@/lib/knowledge/search";
import type { KnowledgeHit } from "@/lib/knowledge/types";
import { currentMember, supabaseServer, type Member } from "@/lib/supabase/server";
import { IconEdit } from "@/components/icons";
import { KnowledgeUndo } from "@/components/knowledge-undo";
import { CorrectForm } from "./correct-form";
import { reviewBulk, reviewKnowledge, type KnowledgeError } from "./actions";
import { SelectAll } from "@/components/select-all";
import { parseDayInput } from "@/lib/forms";
import { fmtDate as formatDate, fmtNumber, localDigits } from "@/lib/format";
import { applyListFilter, customersIn, oneLine, parseListFilter, type Customer, type ListFilter } from "@/lib/knowledge/filters";

type Item = {
  id: string; title: string; content: string; kind: keyof Dict["kKind"]; status: keyof Dict["kStatus"];
  verification: keyof Dict["kVerification"]; author_id: string; observed_at: string; updated_at: string;
  supersedes_id: string | null; created_at?: string; verified_by?: string | null; verified_at?: string | null;
  used_count?: number; last_used_at?: string | null; source_message_id?: string | null;
};
type Sb = Awaited<ReturnType<typeof supabaseServer>>;
const COLS = "id, title, content, kind, status, verification, author_id, observed_at, created_at, updated_at, supersedes_id, verified_by, verified_at, used_count, last_used_at, source_message_id";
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
  const day = (v?: string) => { const r = parseDayInput(v ?? ""); return r && r !== "bad" ? r : undefined; };
  const filter: ReviewFilter = { kind: one(sp.rk), author: one(sp.ra), from: day(one(sp.rf)), to: day(one(sp.rt)) };
  const listFilter = parseListFilter({ kind: one(sp.kind), st: one(sp.st), c: one(sp.c) });
  const list = showItem ? null : await loadList(sb, member, q, filter);
  const bulk = { state: one(sp.bulk), n: Number(one(sp.n) ?? 0), skip: (one(sp.skip) ?? "").split(",").filter(Boolean), undo: !!one(sp.undo) };

  return (
    <main className="page"><div className="page-inner">
      <h1>{d.kTitle}</h1>
      <Form action="/knowledge" className="search-row">
        <label className="visually-hidden" htmlFor="kq">{d.kSearch}</label>
        <input id="kq" className="input" name="q" defaultValue={one(sp.q)} placeholder={d.kSearch} maxLength={500} dir="auto" />
        <button className="btn">{d.kSearchBtn}</button>
      </Form>
      <KnowledgeUndo d={d} sp={sp} back={showItem ? `/knowledge?item=${itemId}` : "/knowledge#review"} />
      {showItem
        ? <Detail sb={sb} d={d} lang={lang} member={member} id={itemId!} error={one(sp.error) as KnowledgeError | undefined} />
        : <List d={d} lang={lang} data={list!} filter={filter} bulk={bulk} listFilter={listFilter} q={q} />}
    </div></main>
  );
}

const fmtDate = (iso: string, lang: string) => formatDate(iso, lang === "en" ? "en" : "ar", { year: true });

function Badges({ d, it }: {
  d: Dict; it: Pick<Item, "kind" | "status" | "verification"> & { corrected?: boolean; recheck?: boolean; title?: string; content?: string };
}) {
  const mismatch = it.title && it.content ? titleMismatch(it.title, it.content).length > 0 : false;
  return (
    <span className="badges">
      <span className="badge">{d.kKind[it.kind]}</span>
      <span className={`badge ${it.status}`}>{d.kStatus[it.status]}</span>
      {it.status === "published" && <span className={`badge ${it.verification}`}>{d.kVerification[it.verification]}</span>}
      {it.corrected && <span className="badge">{d.kCorrected}</span>}
      {it.recheck && <span className="badge warn" data-testid="recheck-badge">{d.kq.recheck}</span>}
      {mismatch && <span className="badge warn" data-testid="mismatch">{d.kMismatchBadge}</span>}
    </span>
  );
}

type Person = { user_id: string; display_name: string };
type ListData = {
  hits: KnowledgeHit[] | null; review: Item[]; reviewTotal: number; recent: Item[]; recheck: Item[]; customers: Customer[];
  lookalikes: Map<string, { id: string; title: string }>; people: Person[];
};

async function loadList(sb: Sb, member: Member, q: string | undefined, filter: ReviewFilter): Promise<ListData> {
  const empty = { review: [], reviewTotal: 0, recheck: [], lookalikes: new Map(), people: [], customers: [] };
  if (q) return { hits: (await searchKnowledge(sb, q)) ?? [], recent: [], ...empty };
  const isAdmin = member.role === "admin";
  const cutoff = recheckCutoff(new Date());
  // RLS returns only what this member may see. Awaiting review uses the one shared definition (same as the dashboard).
  const [{ data }, review, stale, people, accounts] = await Promise.all([
    sb.from("knowledge_items").select(COLS).eq("status", "published").order("updated_at", { ascending: false }).limit(50),
    loadReviewQueue<Item>(sb),
    isAdmin
      ? sb.from("knowledge_items").select(COLS).eq("status", "published")
        .or(`verified_at.lt.${cutoff},and(verified_at.is.null,created_at.lt.${cutoff})`)
        .order("created_at", { ascending: true }).limit(50)
      : Promise.resolve({ data: [] }),
    isAdmin ? sb.from("memberships").select("user_id, display_name").order("display_name") : Promise.resolve({ data: [] }),
    sb.from("accounts").select("id, name, aliases").eq("active", true).order("name").limit(500),
  ]);
  const mine = review.filter((i) => i.author_id === member.userId);
  const published = ((data ?? []) as Item[]).filter((i) => i.status === "published");
  const shown = isAdmin ? filterReview(review, filter) : [];
  const look = shown.length
    ? ((await sb.rpc("knowledge_lookalikes", { p_ids: shown.map((i) => i.id) })).data ?? []) as { id: string; similar_id: string; similar_title: string }[]
    : [];
  return {
    hits: null,
    review: shown,
    reviewTotal: isAdmin ? review.length : 0,
    recheck: ((stale.data ?? []) as Item[]).filter((i) => needsRecheck(i, new Date())),
    lookalikes: new Map(look.map((l) => [l.id, { id: l.similar_id, title: l.similar_title }])),
    people: (people.data ?? []) as Person[],
    customers: (accounts.data ?? []) as Customer[],
    // Drafts the member may see (admins: the review queue; others: their own) with the latest published notes.
    recent: [...(isAdmin ? review : mine), ...published].slice(0, 80),
  };
}

/** One knowledge row: title, one line of the text, status badges, date. */
function Row({ d, lang, it, recheck }: {
  d: Dict; lang: string; recheck?: boolean;
  it: Pick<Item, "id" | "title" | "content" | "kind" | "status" | "verification" | "observed_at"> & { corrected?: boolean };
}) {
  return (
    <li className="k-row" data-testid="k-row">
      <Link className="k-title" href={`/knowledge?item=${it.id}`}><bdi dir="auto">{localDigits(it.title, d.lang)}</bdi></Link>
      {it.content.trim() !== it.title.trim() && <span className="k-line" dir="auto">{localDigits(oneLine(it.content), d.lang)}</span>}
      <span className="k-meta"><Badges d={d} it={{ ...it, recheck }} /><span>{fmtDate(it.observed_at, lang)}</span></span>
    </li>
  );
}

function List({ d, lang, data, filter, bulk, listFilter, q }: {
  d: Dict; lang: string; data: ListData; filter: ReviewFilter; bulk: { state?: string; n: number; skip: string[]; undo: boolean };
  listFilter: ListFilter; q?: string;
}) {
  if (data.hits) {
    const hits = data.hits;
    return (
      <section className="sheet">
        <h2>{d.kResults} <span className="count">{fmtNumber(hits.length, d.lang)}</span></h2>
        {hits.length === 0 ? <div className="empty-state"><p>{d.kNone}</p></div> : (
          <ul className="list">
            {hits.map((h) => <Row key={h.id} d={d} lang={lang} it={{ ...h, corrected: h.corrected }} />)}
          </ul>
        )}
      </section>
    );
  }
  const { review, recheck } = data;
  const now = new Date();
  const rows = (list: Item[]) => (
    <ul className="list">
      {list.map((i) => <Row key={i.id} d={d} lang={lang} it={{ ...i, corrected: !!i.supersedes_id }} recheck={needsRecheck(i, now)} />)}
    </ul>
  );
  const kf = d.kf;
  // The main list: drafts only when asked for (admins review them above).
  const base = listFilter.status === "draft" ? data.recent : data.recent.filter((i) => i.status !== "draft" || !data.reviewTotal);
  const recent = applyListFilter(base, listFilter, data.customers);
  const custChips = customersIn(data.recent, data.customers);
  const href = (patch: Partial<Record<"kind" | "st" | "c", string | undefined>>) => {
    const cur = { kind: listFilter.kind, st: listFilter.status, c: listFilter.customer, q, ...patch };
    const qs = new URLSearchParams(Object.entries(cur).filter(([, v]) => v) as [string, string][]).toString();
    return `/knowledge${qs ? `?${qs}` : ""}#list`;
  };
  const chip = (label: string, active: boolean, to: string, testid?: string) => (
    <Link key={to + label} className="chip" href={to} aria-current={active ? "true" : undefined} data-testid={testid}>{label}</Link>
  );
  const anyFilter = !!(listFilter.kind || listFilter.status || listFilter.customer);
  const filtered = !!(filter.kind || filter.author || filter.from || filter.to);
  const name = new Map(data.people.map((p) => [p.user_id, p.display_name]));
  const kq = d.kq;
  return (
    <>
      {bulk.state === "done" && (
        <p className="flash" role="status" data-testid="bulk-result">
          {kq.bulkDone.replace("{n}", fmtNumber(bulk.n, d.lang))}
          {bulk.skip.length > 0 && <> {kq.bulkSkipped.replace("{n}", fmtNumber(bulk.skip.length, d.lang))}
            {[...new Set(bulk.skip)].map((r) => kq.skipReasons[r as keyof typeof kq.skipReasons] ?? kq.skipReasons.other).join(d.sep)}</>}
        </p>
      )}
      {bulk.state === "none" && <p className="flash error" role="alert" data-testid="bulk-result">{kq.noneSelected}</p>}
      {bulk.state === "failed" && <p className="flash error" role="alert" data-testid="bulk-result">{d.kErrors.failed}</p>}
      {data.reviewTotal > 0 && (
        <section className="panel" id="review">
          <h2>{d.kReview} <span className="count" data-testid="review-count">{fmtNumber(data.reviewTotal, d.lang)}</span></h2>
          <details className="filters" open={filtered}>
            <summary>{kq.filters}</summary>
            <Form action="/knowledge" className="form-grid" data-testid="review-filters">
              <label>{kq.kind}
                <select className="input" name="rk" defaultValue={filter.kind ?? ""}>
                  <option value="">{kq.all}</option>
                  {(["observation", "experience", "policy", "document_excerpt"] as const).map((k) => <option key={k} value={k}>{d.kKind[k]}</option>)}
                </select>
              </label>
              <label>{kq.author}
                <select className="input" name="ra" defaultValue={filter.author ?? ""}>
                  <option value="">{kq.all}</option>
                  {data.people.map((p) => <option key={p.user_id} value={p.user_id}>{p.display_name}</option>)}
                </select>
              </label>
              <label>{kq.from}<input className="input" type="date" dir="ltr" name="rf" defaultValue={filter.from ?? ""} /></label>
              <label>{kq.to}<input className="input" type="date" dir="ltr" name="rt" defaultValue={filter.to ?? ""} /></label>
              <div className="actions"><button className="btn small">{kq.apply}</button>{filtered && <Link className="btn small ghost" href="/knowledge#review">{kq.clear}</Link>}</div>
            </Form>
          </details>
          {filtered && <p className="muted" data-testid="review-showing">{kq.showing.replace("{n}", fmtNumber(review.length, d.lang)).replace("{total}", fmtNumber(data.reviewTotal, d.lang))}</p>}
          {review.length > 0 && (
            <form action={reviewBulk} data-testid="review-bulk">
              <input type="hidden" name="back" value={`/knowledge?${new URLSearchParams(Object.entries({ rk: filter.kind, ra: filter.author, rf: filter.from, rt: filter.to }).filter(([, v]) => v) as [string, string][])}`} />
              <div className="bulk-bar">
                <SelectAll label={kq.selectAll} />
                <button className="btn small" name="action" value="publish">{kq.bulkPublish}</button>
                <button className="btn ghost danger small" name="action" value="archive">{kq.bulkArchive}</button>
              </div>
              <ul className="rows">
                {review.map((i) => {
                  const like = data.lookalikes.get(i.id);
                  return (
                    <li key={i.id} data-testid="review-item">
                      <input type="checkbox" name="ids" value={i.id} aria-label={`${kq.select}: ${i.title}`} />
                      <span className="grow">
                        <Link href={`/knowledge?item=${i.id}`}><b dir="auto">{localDigits(i.title, d.lang)}</b></Link>
                        {like && (
                          <span className="lookalike" data-testid="lookalike">
                            <br />{kq.lookalike} <Link href={`/knowledge?item=${like.id}`} dir="auto">{localDigits(like.title, d.lang)}</Link>
                          </span>
                        )}
                      </span>
                      <Badges d={d} it={{ ...i, corrected: !!i.supersedes_id }} />
                      <span className="muted"><bdi dir="auto">{name.get(i.author_id) ?? ""}</bdi>{d.sep}{fmtDate(i.created_at ?? i.observed_at, lang)}</span>
                    </li>
                  );
                })}
              </ul>
              {data.lookalikes.size > 0 && <p className="muted">{kq.lookalikeHint}</p>}
            </form>
          )}
        </section>
      )}
      {recheck.length > 0 && (
        <section className="panel" data-testid="recheck">
          <h2>{kq.recheck} <span className="count">{fmtNumber(recheck.length, d.lang)}</span></h2>
          <p className="muted">{kq.recheckHint}</p>
          {rows(recheck)}
        </section>
      )}
      <section className="sheet" id="list">
        <div className="sheet-head">
          <h2>{d.kRecent} <span className="count" data-testid="k-count">{fmtNumber(recent.length, d.lang)}</span></h2>
          {anyFilter && <Link className="btn quiet small" href="/knowledge#list">{kf.clear}</Link>}
        </div>
        <div className="k-filters" data-testid="k-filters">
          <div className="chips" role="group" aria-label={kf.status}>
            <span className="chip-label">{kf.status}</span>
            {chip(kf.all, !listFilter.status, href({ st: undefined }))}
            {(["confirmed", "unconfirmed", "draft"] as const).map((st) => chip(kf.status_[st], listFilter.status === st, href({ st }), `chip-st-${st}`))}
          </div>
          <div className="chips" role="group" aria-label={kf.kind}>
            <span className="chip-label">{kf.kind}</span>
            {chip(kf.all, !listFilter.kind, href({ kind: undefined }))}
            {(["observation", "experience", "policy", "document_excerpt"] as const).map((k) => chip(d.kKind[k], listFilter.kind === k, href({ kind: k }), `chip-kind-${k}`))}
          </div>
          {custChips.length > 0 && (
            <div className="chips" role="group" aria-label={kf.customer}>
              <span className="chip-label">{kf.customer}</span>
              {chip(kf.all, !listFilter.customer, href({ c: undefined }))}
              {custChips.map((c) => chip(c.name, listFilter.customer === c.id, href({ c: c.id }), "chip-customer"))}
            </div>
          )}
        </div>
        {recent.length === 0
          ? <div className="empty-state"><p>{anyFilter ? kf.none : d.kEmpty}</p></div>
          : rows(recent)}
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

  const [history, author, newer, confirmer, source, like] = await Promise.all([
    sb.rpc("knowledge_history", { p_id: id }),
    sb.from("memberships").select("display_name").eq("user_id", item.author_id).maybeSingle(),
    item.status === "superseded"
      ? sb.from("knowledge_items").select("id").eq("supersedes_id", id).maybeSingle()
      : Promise.resolve({ data: null }),
    item.verified_by
      ? sb.from("memberships").select("display_name").eq("user_id", item.verified_by).maybeSingle()
      : Promise.resolve({ data: null }),
    // Only the person who wrote the chat message can read it (RLS); others see that it came from chat.
    item.source_message_id
      ? sb.from("messages").select("content, created_at").eq("id", item.source_message_id).maybeSingle()
      : Promise.resolve({ data: null }),
    item.status === "draft" ? sb.rpc("knowledge_lookalikes", { p_ids: [id] }) : Promise.resolve({ data: [] }),
  ]);
  const kq = d.kq;
  const similar = ((like.data ?? []) as { similar_id: string; similar_title: string }[])[0];
  const msg = source.data as { content: string; created_at: string } | null;
  const stale = needsRecheck(item, new Date());
  const versions = (history.data ?? []) as { id: string; title: string; content: string; status: Item["status"]; created_at: string }[];
  const isAdmin = member.role === "admin";
  const isAuthor = item.author_id === member.userId;
  const current = item.status === "draft" || item.status === "published";
  const canCorrect = current && (isAdmin || (isAuthor && item.status === "draft"));

  const actions: (keyof Dict["kActions"])[] = [];
  if (isAdmin && item.status === "draft") actions.push(item.kind === "policy_draft" ? "approve_policy" : "publish");
  if (isAdmin && item.status === "published") {
    if (item.verification !== "verified" || stale) actions.push("verify"); // a stale confirmation can be renewed
    if (item.verification === "verified") actions.push("unverify");
  }
  if (current && (isAdmin || (isAuthor && item.status === "draft"))) actions.push("archive");
  if (isAdmin && item.status === "archived") actions.push("restore");

  return (
    <>
      <p className="m0"><Link className="btn quiet small" href="/knowledge" data-testid="back-link"><span aria-hidden>{d.lang === "ar" ? "→" : "←"}</span> {d.kBack}</Link></p>
      <section className="panel">
        {item.status === "superseded" && (
          <p role="status" className="notice">
            {d.kSuperseded}{" "}
            {newer.data && <Link href={`/knowledge?item=${(newer.data as { id: string }).id}`}>{d.kSeeCurrent}</Link>}
          </p>
        )}
        <h1 className="k-item-title" dir="auto">{localDigits(item.title, d.lang)}</h1>
        <p className="fact" dir="auto" data-testid="fact">{localDigits(item.content, d.lang)}</p>
        <Badges d={d} it={{ ...item, corrected: !!item.supersedes_id }} />
        {current && titleMismatch(item.title, item.content).length > 0 && (
          <p role="status" className="notice">{d.kMismatch.replace("{nums}", titleMismatch(item.title, item.content).join("، "))}</p>
        )}
        <p className="muted">
          {d.kBy}: {(author.data as { display_name: string } | null)?.display_name ?? "—"}{d.sep}{fmtDate(item.observed_at, lang)}
        </p>
        <dl className="provenance" data-testid="provenance">
          <dt>{kq.source}</dt>
          <dd>{item.source_message_id
            ? <>{kq.sourceChat}{msg && <><br /><q dir="auto">{localDigits(msg.content, d.lang)}</q></>}</>
            : kq.sourceManual}</dd>
          {item.status === "published" && <>
            <dt>{d.kVerification.verified}</dt>
            <dd data-testid="confirmed">{item.verified_at
              ? kq.confirmedBy.replace("{name}", (confirmer.data as { display_name: string } | null)?.display_name ?? "—")
                  .replace("{date}", fmtDate(item.verified_at, lang))
              : kq.notConfirmed}
              {stale && <> <span className="badge warn" data-testid="recheck-badge">{kq.recheck}</span></>}</dd>
            <dt>{kq.usedLabel}</dt>
            <dd data-testid="used">{item.used_count
              ? <>{kq.used.replace("{n}", fmtNumber(item.used_count, d.lang))}
                  {item.last_used_at && <>{d.sep}{kq.lastUsed.replace("{date}", fmtDate(item.last_used_at, lang))}</>}</>
              : kq.usedNever}</dd>
          </>}
        </dl>
        {similar && (
          <p role="status" className="notice" data-testid="lookalike">
            {kq.lookalike} <Link href={`/knowledge?item=${similar.similar_id}`} dir="auto">{localDigits(similar.similar_title, d.lang)}</Link>
            <br />{kq.lookalikeHint}
          </p>
        )}
        {error && <p className="error" role="alert">{d.kErrors[error] ?? d.kErrors.failed}</p>}
        {actions.length > 0 && (
          <div className="actions" data-testid="knowledge-actions">
            {actions.map((a) => (
              <form key={a} action={reviewKnowledge}>
                <input type="hidden" name="id" value={item.id} />
                {a === "archive"
                  ? <button className="btn ghost danger small" name="action" value={a}>{d.kActions.archive}</button>
                  : <button className="btn small" name="action" value={a}>
                    {a === "verify" && item.verification === "verified" ? kq.reconfirm : d.kActions[a]}</button>}
              </form>
            ))}
          </div>
        )}
      </section>

      {canCorrect && (
        <details className="panel correct" data-testid="correct">
          <summary className="btn"><IconEdit />{d.kf.correct}</summary>
          <h2 className="visually-hidden">{d.kCorrect}</h2>
          <CorrectForm d={d} id={item.id} content={item.content} policy={item.kind === "policy"} />
        </details>
      )}

      {versions.length > 1 && (
        <section className="panel">
          <h2>{d.kHistory}</h2>
          <ol className="timeline" data-testid="timeline">
            {versions.map((v, i) => (
              <li key={v.id}>
                <span className="block" dir="auto">
                  {v.id === id ? <b dir="auto">{localDigits(v.title, d.lang)}</b> : <Link href={`/knowledge?item=${v.id}`} dir="auto">{localDigits(v.title, d.lang)}</Link>}
                  <br /><span className="muted" dir="auto">{v.content.length > 200 ? v.content.slice(0, 199) + "…" : v.content}</span>
                </span>
                <span className="muted block">{fmtDate(v.created_at, lang)}{d.sep}{i === 0 && v.status !== "superseded" ? d.kCurrent : d.kStatus[v.status]}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}
