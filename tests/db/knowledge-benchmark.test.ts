import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, connect, rpc, seed, type Seed } from "./helpers";

/**
 * Keyword-retrieval benchmark (spec §7, §11 M2: "benchmark retrieval before adding vectors").
 * Prints recall@5, top-1 and abstention per category. Thresholds below are the M2 bar;
 * cross-language queries are reported but not required (keyword search cannot match across languages).
 */
type Bench = { items: Record<string, string>; queries: { q: string; expect: string[]; cat: string }[] };
const bench = JSON.parse(readFileSync(join(__dirname, "../benchmark/knowledge-retrieval.json"), "utf8")) as Bench;

let db: Client;
let s: Seed;
const idOf = new Map<string, string>(); // fixture key → item id

beforeAll(async () => {
  db = await connect();
  s = await seed(db);
  for (const [key, content] of Object.entries(bench.items)) {
    const p = await asUser(db, s.adminA, () =>
      rpc<{ message_id: string }>(db, "post_message", [`k-${randomUUID()}`, content]));
    const saved = await asUser(db, s.adminA, () =>
      rpc<{ id: string }>(db, "save_knowledge_draft", [p.message_id, content.slice(0, 50), content, "observation"]));
    idOf.set(key, saved.id);
  }
});
afterAll(async () => db?.end());

describe("keyword retrieval benchmark", () => {
  it("meets the M2 bar on answerable and unanswerable questions", async () => {
    const keyOf = new Map([...idOf].map(([k, id]) => [id, k]));
    const rows: { cat: string; q: string; ok: boolean; top1: boolean; got: string[] }[] = [];
    for (const { q, expect: want, cat } of bench.queries) {
      const hits = await asUser(db, s.empA, async () =>
        (await db.query("select id from public.search_knowledge($1, 5)", [q])).rows as { id: string }[]);
      const got = hits.map((h) => keyOf.get(h.id) ?? "?");
      const ok = want.length === 0 ? got.length === 0 : want.every((k) => got.includes(k));
      rows.push({ cat, q, ok, top1: want.length > 0 && got[0] === want[0], got });
    }

    const by = (cats: string[]) => rows.filter((r) => cats.includes(r.cat));
    const rate = (rs: typeof rows, f: (r: (typeof rows)[number]) => boolean) =>
      rs.length ? rs.filter(f).length / rs.length : 1;
    const answerable = by(["ar", "en", "mixed", "variant"]);
    const report = {
      recall_at_5: rate(answerable, (r) => r.ok),
      top1: rate(answerable, (r) => r.top1),
      abstention: rate(by(["none"]), (r) => r.ok),
      cross_lang_recall: rate(by(["cross_lang"]), (r) => r.ok),
      per_category: Object.fromEntries(["ar", "en", "mixed", "variant", "cross_lang", "none"]
        .map((c) => [c, `${by([c]).filter((r) => r.ok).length}/${by([c]).length}`])),
      misses: rows.filter((r) => !r.ok).map((r) => `[${r.cat}] ${r.q} → ${r.got.join(",") || "∅"}`),
    };
    console.log("KNOWLEDGE_BENCHMARK", JSON.stringify(report, null, 2));

    expect(report.recall_at_5).toBeGreaterThanOrEqual(0.9);
    expect(report.abstention).toBeGreaterThanOrEqual(0.9);
  });
});
