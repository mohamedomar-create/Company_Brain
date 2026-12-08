# Company Brain — M0 Plan (awaiting owner approval)

Date: 2026-12-08 · Spec: `docs/SPEC.md` v1.0 · Status: **approved by owner 2026-12-08 (decisions A–F accepted)**

---

## 1. Repository and infrastructure audit

| Item | Finding |
|---|---|
| GitHub repo `mohamedomar-create/Company_Brain` | Empty (no commits on `main`). Clean bootstrap needed. Nothing to preserve or migrate. |
| Supabase | A project named **Company_Brain** already exists (ref `eqtdzyjujpyfremoojir`, eu-west-1, Postgres 17, healthy, 0 tables). I propose using it as **dev/staging with synthetic data only**. |
| Vercel | Not reachable from this environment (no connector, API blocked). Owner links the repo in the Vercel dashboard when we first need a phone-testable URL (end of M1). |
| Local tooling | Node 22, pnpm, PostgreSQL 16 binaries (usable for fast local RLS/integration tests). Docker CLI present but no daemon, so the full Supabase local stack is not guaranteed. |
| Current stable versions (npm, today) | next 16.5, @supabase/supabase-js 2.120, @supabase/ssr 0.12, zod 4.6, vitest 5.1, @playwright/test 1.65, supabase CLI 3.5. Pinned at bootstrap time, not before. |

---

## 2. Contradictions and unnecessary complexity found in the spec

Each item lists the problem and the simpler resolution I propose. All are recorded as ADRs in `docs/DECISIONS.md`.

1. **"Transactional writes" vs. the Supabase JS client.** supabase-js cannot run a multi-statement transaction. The spec needs record + audit event + idempotency to commit together.
   → **Every business write is one small Postgres function (RPC)** called with the user's own session, so RLS still applies and the whole write is atomic. TypeScript validates; SQL commits. No direct DB driver, no service-role writes for normal users.

2. **`approvals` table and "pending draft / clarification" are the same thing.** Both are "a proposed action waiting for the user, bound to payload, actor, expiry and record version".
   → **One `pending_actions` table** (`kind = clarification | confirmation`). Removes a table and a code path.

3. **`jobs` table with lease/attempts for in-app reminders.** Reminders are deterministic SQL inserts into the chat, so leasing and retries add machinery without benefit.
   → **pg_cron (inside Supabase) calls one SQL function every few minutes.** It inserts reminder messages with a unique dedupe key (`ON CONFLICT DO NOTHING`), so retries cannot duplicate. No HTTP job endpoint, no secret, no Vercel cron. A `jobs` table is added only in M5 if media processing needs background work.
   Side benefit: Vercel Hobby cron runs only daily, and Hobby forbids commercial use anyway.

4. **`rules` with trigger/condition/action** drifts toward the workflow DSL the spec itself forbids.
   → **Typed settings**, not rules: routing owner per request type, reminder hours, escalation after N days, finance review on/off. Stored as validated JSON in `workspaces.settings` plus a versioned `settings_history` audit. "Founder proposes a rule" = a knowledge item of kind `policy_draft` until an admin approves.

5. **Five roles implied (employee, manager, admin, founder, + explicit raw-message permission).**
   → **Three roles: `employee`, `manager`, `admin`.** Founder = admin. Manager scope = members of the same department. Raw employee messages are visible to their owner only; no role sees them by default (no extra permission system in MVP).

6. **Multi-workspace seed vs. single-workspace pilot.** Two fake workspaces are needed to *test* isolation, not to *use* it.
   → Each user belongs to exactly one workspace in MVP; no workspace switcher. `workspace_id` everywhere + RLS still enforce isolation.

7. **"Dependent actions commit together" in a multi-intent message** could become a general transaction planner.
   → Only one dependency is supported: a task created *for* a new opportunity. That pair has one combined RPC. Everything else is independent and reported per action.

8. **Async processing pipeline** is implied by "processing status".
   → **Synchronous request** (`POST /api/chat`) with a strict timeout. The message is saved first (idempotency key), status is updated, reply is returned. On timeout the message stays saved with a Retry button. No queue, no websocket; chat refreshes after send and on focus.

9. **PWA** could mean service workers and offline sync.
   → Web app manifest + icons only (installable). No service worker in MVP; offline is explicitly out of scope.

10. **AI SDK per provider.** SDKs churn and add weight.
    → One adapter file using `fetch` against the chosen provider's REST API with JSON-schema structured output. Interface: `extract()`, `answer()` (later `transcribe()`). Model ID, prices and limits in one server config module.

11. **Separate isolated test database.** Supabase branching costs money; Docker stack not reliable here.
    → Unit tests need no DB. Integration/RLS tests run on a **local Postgres 16** with a tiny `auth` stub (`auth.uid()` reads a session setting) applying the same migrations. Final gate checks also run against the staging Supabase project with synthetic data.

12. **Spec says "do not push without approval"**, while this cloud session is ephemeral (unpushed work is lost when it ends).
    → Proposal: I push milestone work only to the branch `claude/beautiful-edison-hwn5wv`, never to `main`; merging to `main` stays your decision. Needs your yes (Decision F).

---

## 3. Proposed architecture

```
Browser (PWA, Arabic RTL default)
   │  Supabase Auth session cookie
   ▼
Next.js app on Vercel (one app: pages + /api routes)
   ├─ lib/domain   zod schemas, state transitions, date resolution (Africa/Cairo)
   ├─ lib/ai       fetch adapter, prompts, budget guard  ── HTTPS ──▶ one AI provider
   ├─ lib/knowledge keyword retrieval
   └─ lib/db       user-scoped Supabase client → RPC functions
   ▼
Supabase (Postgres 17 + Auth + Storage later)
   ├─ RLS on every workspace table (deny by default)
   ├─ RPC write functions (atomic: record + event + idempotency)
   ├─ ar_normalize() + pg_trgm for Arabic/English search
   └─ pg_cron → run_reminders() → inserts chat messages (0 tokens)
```

**Runtime dependencies (6):** `next`, `react`, `react-dom`, `@supabase/supabase-js`, `@supabase/ssr`, `zod`.
**Dev dependencies:** `typescript`, `vitest`, `@playwright/test`, `supabase` (CLI, migrations), Next's ESLint config.
**Not used:** Tailwind/UI kits (plain CSS with logical properties handles RTL for 4 screens), i18n libraries (one `ar`/`en` dictionary file), state libraries, ORMs, AI SDKs, LangChain, Redis, pgvector (until M2 benchmark proves need).

**Message flow (implements spec §4):**
1. Client sends `{text, client_key}`. Server derives user/workspace/role from session.
2. `insert message … on conflict (conversation_id, client_key) do nothing` → duplicate retry returns the stored result.
3. Exact quick-command / button → deterministic handler (no model).
4. Otherwise budget reserve → one model call → zod-validate the proposal (allowlisted intent types only).
5. Server resolves account/product aliases, Cairo dates, permissions, duplicates. Missing/ambiguous → one `pending_actions` clarification. Sensitive → confirmation card.
6. Complete routine actions → one RPC each → deterministic reply card. Success shown only after commit.
7. Budget settled with actual tokens. Timeout/budget-exhausted → message kept, Retry/manual buttons shown.

**Permissions model:**
- Reads: RLS (employee: own conversation, own/assigned records, published knowledge; manager: + same department; admin: workspace).
- Writes: RPC functions recheck actor + workspace + record version inside SQL.
- Service role key: server-only, used only for admin invites and the budget ledger function. pg_cron runs inside the DB.

---

## 4. Database outline (added per milestone)

All tables: `id uuid pk`, `workspace_id` (FK, composite FKs to keep references in one tenant), `created_at`, `updated_at` (UTC). RLS enabled, deny by default.

| Milestone | Table | Key fields |
|---|---|---|
| M1 | `workspaces` | name, timezone (`Africa/Cairo`), currency (`EGP`), settings jsonb (validated) |
| M1 | `memberships` | user_id → auth.users, role (employee/manager/admin), department, active |
| M1 | `conversations` | owner_id; unique (workspace_id, owner_id) |
| M1 | `messages` | conversation_id, author (user/brain/system), content, status (received/processing/done/failed), client_key unique per conversation, meta jsonb (cards) |
| M1 | `events` | append-only audit: actor_id, entity, entity_id, action, before/after (safe fields), source_message_id |
| M1 | `ai_budget` | workspace_id, month, cap_egp, reserved_egp, spent_egp (row-locked by reserve/settle functions) |
| M1 | `ai_usage` | request_id, provider, model, input/output tokens, cost_estimate_egp, fx_rate, status; no prompts |
| M2 | `knowledge_items` | title, content, kind (observation/experience/policy_draft/policy/document_excerpt), account_id?, product_id?, author_id, source_message_id, visibility (private/team/workspace), verification (unverified/verified), observed_at, supersedes_id, search_text (normalized, GIN trigram) |
| M3 | `accounts` | name, aliases text[], location?, owner_id, search_text |
| M3 | `products` | name, aliases text[], active, search_text |
| M3 | `opportunities` | account_id, product_id?, description, quantity?, value? (null ≠ 0), currency?, owner_id, stage, next_action, next_action_date?, no_next_reason?, outcome?, source_message_id, version |
| M3 | `tasks` | title, assignee_id, creator_id, linked entity?, due_at? (null = unscheduled), status, acknowledged_at, completion_note, source_message_id, version |
| M3 | `pending_actions` | user_id, kind (clarification/confirmation), payload jsonb (zod), target entity + version?, expires_at, status |
| M4 | `requests` | type (order/service/collection/idea), account_id?, payload jsonb (zod per type), owner_id?, status, source_message_id, version |
| M4 | `reminders_sent` | dedupe_key unique (event/recipient/date), sent_at. Used by pg_cron function |
| M4 | `settings_history` | versioned copies of approved settings (routing, hours, escalation) |
| M5 | `attachments` | source_message_id, storage_key, content_type, size, sha256 (unique per workspace), extraction status, text |

State transitions (opportunity stages, task and request statuses) are enforced in SQL functions and mirrored in TypeScript for UI and tests.
Money: totals via SQL `group by currency`, `value is null` counted separately. Never summed by the model.

---

## 5. File tree (end of M1; later milestones add files in the same folders)

```
Company_Brain/
├─ README.md                  setup, env, scripts, how to run tests
├─ .env.example               names only, no values
├─ package.json  tsconfig.json  next.config.ts  playwright.config.ts  vitest.config.ts
├─ app/
│  ├─ layout.tsx              dir="rtl"/"ltr", font, manifest
│  ├─ manifest.ts
│  ├─ globals.css
│  ├─ login/page.tsx          email + 6-digit code
│  ├─ (app)/chat/page.tsx     default landing
│  ├─ (app)/work/page.tsx     M3
│  ├─ (app)/manage/page.tsx   M3
│  ├─ (app)/admin/page.tsx    members, budget
│  └─ api/chat/route.ts       POST message (idempotent)
├─ components/                Composer, MessageList, RecordCard, NavBar
├─ lib/
│  ├─ env.ts                  zod-validated env, server/client split
│  ├─ i18n.ts                 ar/en dictionary
│  ├─ supabase/{server,browser,admin}.ts
│  ├─ domain/                 schemas.ts, dates.ts, transitions.ts
│  ├─ ai/                     adapter.ts, config.ts, prompts.ts, budget.ts
│  ├─ knowledge/              normalize.ts, search.ts (M2)
│  └─ db/                     queries.ts, actions.ts (RPC wrappers)
├─ supabase/
│  ├─ config.toml
│  ├─ migrations/             0001_foundation.sql …
│  └─ seed.sql                two fake workspaces, synthetic users
├─ tests/
│  ├─ unit/                   normalize, dates, schemas, budget math, transitions
│  ├─ db/                     RLS + RPC tests on local Postgres (auth stub)
│  ├─ e2e/                    Playwright: login, send, reload, retry
│  └─ benchmark/              labelled Arabic/mixed messages (M2–M3)
└─ docs/  SPEC.md  M0-PLAN.md  DECISIONS.md  PROGRESS.md
```

---

## 6. AI provider approach

- **M1 works fully without any AI key** (manual mode: notes saved as draft knowledge, quick commands work, AI actions visibly disabled). So the provider decision does not block M1.
- **Shortlist to benchmark** (economical tier with JSON-schema structured output and Arabic quality): Google Gemini Flash family, OpenAI mini family, Anthropic Haiku family. Exact model IDs, current prices, data-use terms (training, retention), region and rate limits are **not verified yet**. I'll verify them from the vendors' current docs before enabling any provider, and record the results in `DECISIONS.md`. Free tiers only with synthetic data.
- **Selection rule:** on the 100–200 message benchmark, cheapest model meeting ≥95% exact critical-field extraction and correct abstention, with acceptable p95 latency.
- **Budget:** monthly cap per workspace in `ai_budget`. Each call reserves its maximum cost under a row lock, then settles to the actual cost. Thresholds 20k/25k/28k/30k EGP are configurable. Budget exhausted → reading and manual actions keep working.

**Infrastructure cost estimate (to verify):** Vercel Pro (commercial use requires it) ≈ USD 20/month + Supabase Pro ≈ USD 25/month ≈ **EGP 2,450/month** at the planning rate of 54. Text AI estimated at EGP 800–3,500. Comfortably under the EGP 10,000 target.

---

## 7. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Supabase built-in email is rate-limited (a few emails/hour) | Invites/logins fail at pilot scale | Fine for M1 testing. Configure custom SMTP (e.g. a transactional email service) before the 5-user pilot |
| Arabic extraction quality on Egyptian slang / mixed text | Wrong records | Benchmark set first, strict validation, clarification instead of guessing, unknown = null |
| Logic split between TS validation and SQL functions | Drift, harder maintenance | Thin SQL (commit + audit only), one test per RPC, transitions table mirrored and tested both sides |
| RLS mistakes leak data across tenants | Severe | Deny-by-default, two seeded workspaces, automated cross-tenant tests every milestone |
| Vercel function timeout on slow model calls | Lost UX, retries | Message saved before the AI call, single retry, idempotent replay, strict model timeout |
| Prompt injection via stored knowledge | Unauthorized action | Model can only propose allowlisted intents. Server validates permissions. Retrieved text is marked as data |
| Cost drift (FX, pricing changes) | Budget overrun | Ledger from the first call, hard cap in DB, manual invoice reconciliation monthly |
| Privacy / patient data | Legal exposure | Synthetic data until approved; capture warning; no clinical content in AI pipeline; legal review before real data |
| Ephemeral cloud session | Lost work | Push milestone commits to the session branch (Decision F) |
| Solo maintenance | Bus factor | 6 runtime deps, docs current, migrations in git, every gate has a written manual test |

---

## 8. Acceptance criteria per milestone

**M1 — Chat + foundation**
- Invited user logs in with email code; uninvited email cannot sign up.
- Send message → reload → message persists in order; same `client_key` resent 3× → exactly one row.
- User of workspace A cannot read/write any row of workspace B (automated RLS tests on both seeded workspaces).
- Without an AI key: AI actions show "unavailable", a note can still be saved as a draft knowledge item.
- With an AI key (synthetic data): one real call writes an `ai_usage` row with actual tokens and settles `ai_budget`. Exceeding the cap blocks the call cleanly.
- Build output contains no service-role key or provider key (automated grep of `.next/static`).
- Arabic RTL default, English switch, works on a 360 px wide screen.

**M2 — Knowledge memory**
- Known question answered with a source card (record ID + date) the user is allowed to see.
- Missing information → "مفيش معلومة مسجلة عن ده" (no fabrication).
- Cross-tenant and private-visibility items never retrieved (test).
- Correction creates a new version (`supersedes_id`); the next answer reflects it; history is kept.
- Prompt never contains more than 5 snippets / 6 turns (asserted in test).
- Keyword benchmark recall reported. pgvector is added only if it fails.

**M3 — Work engine**
- `مستشفى النيل محتاجة ١٠ أجهزة BiPAP وعرض سعر الخميس` → 1 opportunity (value null) + 1 task, Thursday shown as an absolute date. Replayed 3× → still exactly 1 + 1.
- Ambiguous account → clarification draft, nothing committed.
- `مش ١٠ أجهزة، هما ٦` → updates that record, event history preserved.
- Unauthorized edit / stale version / invalid transition → rejected with a clear message.
- Management totals by currency, unknown values counted separately. Numbers match the SQL fixture exactly.

**M4 — Follow-up and workflows**
- Reminder function run twice for the same day → one message per recipient. `ai_usage` unchanged (0 tokens).
- `العميل وعد يحول ٣٠٠ ألف الأحد` → collection request (a promise, not a receipt) + reminder.
- Missing routing owner → unassigned exception visible to managers.
- Every request transition is audited and blocked when unauthorized.

**M5 — Media and hardening**
- Same file uploaded twice → processed once (hash). Size/MIME limits enforced server-side.
- Budget exhaustion → manual paths still work.
- Rate limits, backup restore drill done, real-device RTL check, security test list from spec §10 passes.

Each gate ends with: test run output, a manual walkthrough, known limitations, and a stop for your approval.

---

## 9. Owner decisions needed (blocking M1)

| # | Decision | My recommendation |
|---|---|---|
| A | Repository | Use `mohamedomar-create/Company_Brain` (empty) as the single repo |
| B | Supabase project | Existing **Company_Brain** = dev/staging, synthetic data only. Create a separate production project before the pilot (M5) |
| C | Login method | Invite-only, **email + 6-digit code** (no passwords, no SMS cost). Custom SMTP before pilot |
| D | AI for development | Start M1 in manual mode. After M1 you choose one provider for benchmarking with synthetic data; I verify its current terms and pricing first |
| E | Vercel | You import the repo at vercel.com/new when M1 is ready for phone testing (I can't reach Vercel from here) |
| F | Pushing | I push each milestone only to branch `claude/beautiful-edison-hwn5wv` (never `main`) so work survives this ephemeral session |

Non-blocking, needed before pilot: permitted staff and data, routing owners, reminder hours, budget cap, retention policy, privacy/legal review.
