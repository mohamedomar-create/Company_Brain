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

Details and rationale: `docs/M0-PLAN.md` §2.
