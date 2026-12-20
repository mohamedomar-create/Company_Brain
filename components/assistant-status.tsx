import Link from "next/link";
import type { Health } from "@/lib/ai/health";
import type { Dict } from "@/lib/i18n";
import { fmtDate, fmtNumber, localDigits, type Lang } from "@/lib/format";

/** Plain-words reason for an assistant failure code. */
export function reasonText(d: Dict, code: string | null): string {
  if (!code) return d.aiReasons.other;
  if (/^http_5\d\d$/.test(code)) return d.aiReasons.http_5xx;
  return (d.aiReasons as Record<string, string>)[code] ?? d.aiReasons.other;
}

/** Settings panel: is it working, why not, what is missing, how often it failed. */
export function AssistantStatus({ d, h, lang }: { d: Dict; h: Health; lang: string }) {
  const L: Lang = lang === "en" ? "en" : "ar";
  const when = (iso: string) => localDigits(`${fmtDate(iso, L)} ${new Intl.DateTimeFormat("en-GB",
    { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Africa/Cairo" }).format(new Date(iso))}`, L);
  return (
    <section className="panel" id="assistant" data-testid="assistant-status">
      <h2>{d.aiStatusTitle}: <span className={`badge ${h.down ? "overdue" : "done"}`}>{h.down ? d.aiDown : d.aiUp}</span></h2>
      {h.down && <p role="status">{reasonText(d, h.reason)}</p>}
      {h.missing.length > 0 && (
        <p>{d.aiMissing} <span dir="ltr">{h.missing.join(", ")}</span><br /><span className="muted">{d.aiFix}</span></p>
      )}
      {h.total7d === 0 ? <p className="muted">{d.aiNoFailures}</p> : (
        <>
          <p><b>{d.aiFailures7d}: {fmtNumber(h.total7d, L)}</b>
            {h.lastFailureAt && <span className="muted">{d.sep}{d.aiLastFailure}: {when(h.lastFailureAt)}</span>}</p>
          <ul className="rows">
            {Object.entries(h.byReason).sort((a, b) => b[1] - a[1]).map(([code, n]) => (
              <li key={code}><span className="grow">{reasonText(d, code)}</span>
                <b>{fmtNumber(n, L)}</b></li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** Shown to admins on every page while the assistant is down. */
export function AssistantBanner({ d, h }: { d: Dict; h: Health }) {
  if (!h.down) return null;
  return (
    <p className="notice banner" role="status" data-testid="assistant-banner">
      {d.aiBanner} {reasonText(d, h.reason)} <Link href="/admin#assistant">{d.aiBannerLink}</Link>
    </p>
  );
}

/** The publishing rule, word for word the same everywhere it is shown. */
export function PublishRule({ d }: { d: Dict }) {
  return (
    <section className="panel" id="publish-rule" data-testid="publish-rule">
      <h2>{d.pubRuleTitle}</h2>
      <ul>{d.pubRule.map((line) => <li key={line}>{line}</li>)}</ul>
    </section>
  );
}
