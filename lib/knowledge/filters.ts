import { normalizeForMatch } from "@/lib/domain/dates";

/** Phase 4: the knowledge list's filter chips (type, status, customer). Pure, unit-tested. */
export type ListStatus = "confirmed" | "unconfirmed" | "draft";
export type ListFilter = { kind?: string; status?: ListStatus; customer?: string };
export type Filterable = { title: string; content: string; kind: string; status: string; verification: string };
export type Customer = { id: string; name: string; aliases?: string[] | null };

const KINDS = new Set(["observation", "experience", "policy", "policy_draft", "document_excerpt"]);
const STATUSES = new Set<ListStatus>(["confirmed", "unconfirmed", "draft"]);

export function parseListFilter(sp: { kind?: string; st?: string; c?: string }): ListFilter {
  return {
    kind: sp.kind && KINDS.has(sp.kind) ? sp.kind : undefined,
    status: sp.st && STATUSES.has(sp.st as ListStatus) ? (sp.st as ListStatus) : undefined,
    customer: sp.c && /^[0-9a-f-]{36}$/i.test(sp.c) ? sp.c : undefined,
  };
}

/** Does the note talk about this customer (its name or any spelling the directory knows)? */
export function mentions(item: Pick<Filterable, "title" | "content">, c: Customer): boolean {
  const text = normalizeForMatch(`${item.title} ${item.content}`);
  return [c.name, ...(c.aliases ?? [])].some((n) => {
    const k = normalizeForMatch(n).trim();
    return k.length >= 2 && text.includes(k);
  });
}

export function statusOf(i: Pick<Filterable, "status" | "verification">): ListStatus | null {
  if (i.status === "draft") return "draft";
  if (i.status === "published") return i.verification === "verified" ? "confirmed" : "unconfirmed";
  return null;
}

export function applyListFilter<T extends Filterable>(items: T[], f: ListFilter, customers: Customer[]): T[] {
  const cust = f.customer ? customers.find((c) => c.id === f.customer) : undefined;
  return items.filter((i) =>
    (!f.kind || i.kind === f.kind || (f.kind === "policy" && i.kind === "policy_draft"))
    && (!f.status || statusOf(i) === f.status)
    && (!f.customer || (!!cust && mentions(i, cust))));
}

/** The customers the listed notes talk about most: these become chips (at most `max`). */
export function customersIn(items: Filterable[], customers: Customer[], max = 6): (Customer & { count: number })[] {
  return customers
    .map((c) => ({ ...c, count: items.filter((i) => mentions(i, c)).length }))
    .filter((c) => c.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, max);
}

/** First line of a note, for the one-line preview under the title. */
export function oneLine(text: string, max = 140): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
