# Architecture Decision Records

Status key: **Proposed** · **Accepted** · **Superseded**

| # | Decision | Status | Why |
|---|---|---|---|
| ADR-001 | One repo, one Next.js app, one Supabase project per environment, Vercel hosting | Accepted (hosting superseded by ADR-019) | Spec §3. Simplest deployable monolith |
| ADR-002 | All writes go through small Postgres functions (SECURITY DEFINER, explicit actor/tenant checks); clients have read-only RLS and no write grants | Accepted (refined in M1) | supabase-js has no transactions; functions give atomic record + audit + idempotency, and direct table writes are impossible |
| ADR-003 | One `pending_actions` table replaces separate approvals and drafts | Accepted | Same shape: proposed payload, actor, expiry, record version |
| ADR-004 | Reminders via pg_cron + SQL function with unique dedupe keys; no HTTP job endpoint or Vercel cron | Accepted | Deterministic, 0 tokens, retry-safe, avoids Vercel cron limits |
| ADR-005 | Typed settings (routing, hours, escalation) instead of a trigger/condition/action rules engine | Accepted | Avoids a workflow DSL the spec forbids |
| ADR-006 | Three roles: employee, manager (same department), admin (includes founder) | Accepted | Fewer permission paths to test |
| ADR-007 | Synchronous chat processing with idempotent message save first; no queue/websocket | Accepted | Simplest reliable flow at 30 users |
| ADR-008 | No AI SDK; one fetch-based adapter with JSON-schema structured output | Accepted | Fewer deps, provider-agnostic, config in one file |
| ADR-009 | Plain CSS with logical properties, no UI framework; one ar/en dictionary file | Accepted | 4 screens do not justify Tailwind/i18n libraries |
| ADR-010 | Keyword search (normalized Arabic + pg_trgm) first; pgvector only if benchmark fails | Accepted | Spec §7 |
| ADR-011 | DB tests on local Postgres with a small `auth` stub (`tests/db/auth-stub.sql`); E2E on staging Supabase with synthetic users | Accepted | Isolated, free, fast. Full local Supabase (Docker) was tried and is unavailable here (image registry limits) |
| ADR-012 | Login: invite-only email + 6-digit code | Accepted | No passwords, no SMS cost |
| ADR-013 | M1 works without an AI key; provider chosen by benchmark after terms are verified | Accepted | Provider decision does not block foundation |

| ADR-014 | Next.js Cache Components off | Accepted (M1) | Every screen is private and per-user; the extra caching model adds complexity without benefit |
| ADR-015 | No Supabase service-role key in the app. Server-only operations (Brain replies, AI ledger) require `BRAIN_SERVER_SECRET`, checked by hash in the DB | Accepted (M1) | A leaked app secret cannot bypass RLS; it can only write Brain replies and ledger rows |
| ADR-016 | Invite-only via a trigger on `auth.users` that rejects emails without an open invitation and creates membership + conversation | Accepted (M1) | No admin API key needed; members log in with an email code |
| ADR-017 | AI adapter targets the OpenAI-compatible chat-completions API with JSON-schema output (fetch, no SDK) | Accepted (M1) | One small file works with several providers; provider chosen later by benchmark |
| ADR-018 | AI is enabled only when model **and** prices are configured; every call reserves its maximum cost under a row lock, then settles to actual tokens | Accepted (M1) | Cost is always measurable; concurrent calls cannot exceed the cap |
| ADR-019 | Host on Railway (project `company-brain`, auto-deploy from protected `main`) instead of Vercel | Accepted (2026-12-09) | Railway is reachable and manageable from Claude Code sessions (API token) and deploys from GitHub on merge |
| ADR-020 | Knowledge search = normalized Arabic/English keywords (`private.search_terms`: diacritics, alef/ya/ta-marbuta, Arabic digits, prefixes و/ف/ال/بال/لل, simple English plurals) + pg_trgm ranking; abstain unless most query terms match. No pgvector | Accepted (M2) | Benchmark (`tests/benchmark`): recall@5 96%, top-1 93%, abstention 100% on Arabic/English questions. Misses: question and note in different languages (0/2) — the AI path adds a translated `search_query`; revisit vectors only if real use shows this matters |
| ADR-021 | A correction never edits text in place: it inserts a new version (`supersedes_id`) and marks the old one `superseded`. Search and answers use only current versions; history stays readable | Accepted (M2) | Spec §6: preserve history, correction reflected in answers |
| ADR-022 | Employee notes start as private drafts; an admin publishes them. Admin notes publish directly (founder experience). Policies are always `policy_draft` until an admin approves (`approve_policy`). Only admins correct published items; authors correct their own drafts | Accepted (M2) | Spec §6: opinions are not facts; policy only after approval |
| ADR-023 | Answers: keyword search first (free); with no hits the Brain abstains without a model call. With hits, one bounded answer call gets ≤5 snippets (600 chars each, no chat history) as untrusted data, labelled S1–S5; any cited id outside them rejects the answer and the source list is shown instead | Accepted (M2) | Spec §7: no invented references, ≤5 snippets, cost bounded |
| ADR-024 | Added a fourth screen, **Knowledge** (`/knowledge`): search, item detail with history, correction form, admin review buttons. Chat source cards link to it | Accepted (M2) | Spec §2 lists three screens, but corrections and admin review need a place to inspect and edit sources |
| ADR-025 | Work records (opportunities, tasks) are written only through SECURITY DEFINER functions with explicit checks, optimistic `version`, and an idempotency key `msg:<message id>:<key>` (chat) or `form:<uuid>` (forms). Replays return the existing record | Accepted (M3) | Spec gate: one message creates the intended records exactly once |
| ADR-026 | The server resolves customers, products and dates deterministically (directory names/aliases as whole words, `Africa/Cairo` calendar). The AI only proposes hints; a name, number or date phrase that is not in the employee's message is dropped | Accepted (M3) | Spec §0/§5: never invent prices, dates or names; unknown value stays null |
| ADR-027 | Anything unclear becomes a clarification in `pending_actions` (one open per user, 15-minute expiry, claimed atomically once): which customer, which day (a weekday equal to today), which opportunity. Answers come from chat buttons (only offered values accepted) or a typed number/date/name | Accepted (M3) | Spec gate: ambiguous account produces a draft, nothing committed |
| ADR-028 | Without an AI provider, a message that names a known customer or holds a quantity, price or date gets buttons (opportunity / task / note / no) instead of a guess. Prefixed commands (`فرصة:`, `مهمة:`, `فكرني …`, `مش ١٠ …، هما ٦`, lists) need no AI | Accepted (M3) | Works today in manual mode; no record is created without the employee choosing it |
| ADR-029 | Money is stored with its currency (EGP/USD/EUR) or not at all; totals are per currency and opportunities without a value are counted apart, never as zero. No currency conversion | Accepted (M3) | Spec gate: unknown monetary values not zero; totals accurate |
| ADR-030 | Two new screens: **شغلي / My work** (`/work`, everyone) and **متابعة الشغل / Team work** (`/manage`, managers and admins; managers see their department through RLS). Customers and products are edited in the admin page; any member may add a customer | Accepted (M3) | Spec §2/§11 list My Work and a management list |

Details and rationale: `docs/M0-PLAN.md` §2.
