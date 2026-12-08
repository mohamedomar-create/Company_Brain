# Architecture Decision Records

Status key: **Proposed** (awaiting owner approval in M0) · **Accepted** · **Superseded**

| # | Decision | Status | Why |
|---|---|---|---|
| ADR-001 | One repo, one Next.js app, one Supabase project per environment, Vercel hosting | Proposed | Spec §3. Simplest deployable monolith |
| ADR-002 | All business writes go through small Postgres RPC functions called with the user's session | Proposed | supabase-js has no transactions; RPC gives atomic record + audit + idempotency while RLS still applies |
| ADR-003 | One `pending_actions` table replaces separate approvals and drafts | Proposed | Same shape: proposed payload, actor, expiry, record version |
| ADR-004 | Reminders via pg_cron + SQL function with unique dedupe keys; no HTTP job endpoint or Vercel cron | Proposed | Deterministic, 0 tokens, retry-safe, avoids Vercel cron limits |
| ADR-005 | Typed settings (routing, hours, escalation) instead of a trigger/condition/action rules engine | Proposed | Avoids a workflow DSL the spec forbids |
| ADR-006 | Three roles: employee, manager (same department), admin (includes founder) | Proposed | Fewer permission paths to test |
| ADR-007 | Synchronous chat processing with idempotent message save first; no queue/websocket | Proposed | Simplest reliable flow at 30 users |
| ADR-008 | No AI SDK; one fetch-based adapter with JSON-schema structured output | Proposed | Fewer deps, provider-agnostic, config in one file |
| ADR-009 | Plain CSS with logical properties, no UI framework; one ar/en dictionary file | Proposed | 4 screens do not justify Tailwind/i18n libraries |
| ADR-010 | Keyword search (normalized Arabic + pg_trgm) first; pgvector only if benchmark fails | Proposed | Spec §7 |
| ADR-011 | DB tests on local Postgres 16 with an `auth.uid()` stub; gate checks also on staging Supabase | Proposed | Isolated, free, fast |
| ADR-012 | Login: invite-only email + 6-digit code | Proposed | No passwords, no SMS cost |
| ADR-013 | M1 works without an AI key; provider chosen by benchmark after terms are verified | Proposed | Provider decision does not block foundation |

Details and rationale: `docs/M0-PLAN.md` §2.
