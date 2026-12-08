# Company Brain

Private conversational operating layer for TotalCare Egypt (pilot). Each employee has one private chat with the Brain in Egyptian Arabic or English; the Brain remembers, organizes and follows up.

**Status:** M1 (chat + foundation) built — see `docs/PROGRESS.md`.
Docs: `docs/SPEC.md` (product contract) · `docs/M0-PLAN.md` (architecture) · `docs/DECISIONS.md` · `docs/PROGRESS.md`.

## Stack

One Next.js app (pages + API) · one Supabase project (Postgres, Auth) · Vercel hosting · optional single AI provider.
Runtime dependencies: `next`, `react`, `react-dom`, `@supabase/supabase-js`, `@supabase/ssr`, `zod`, `server-only`.

```
app/            screens (login, chat, admin) and /api/chat
components/     chat UI, nav
lib/            env, i18n, supabase clients, domain rules, ai (adapter, cost, interpret), brain.ts
supabase/       config, migrations (source of truth for the database), email template
tests/          unit (vitest) · db (vitest on local Postgres) · e2e (Playwright)
scripts/        secret scan, mock AI provider (tests only)
```

## Security model (short)

- Browsers and the app read data only through Postgres row-level security. No table accepts direct writes.
- Every write is a database function that checks who is calling (`supabase/migrations/*_foundation.sql`).
- Only invited emails can create an account (a database trigger on `auth.users` refuses everyone else).
- Brain replies and the AI cost ledger require `BRAIN_SERVER_SECRET` (server-only). The Supabase service-role key is **not** used by the app.

## Local setup

1. `pnpm install`
2. `cp .env.example .env.local` and fill in the Supabase URL + publishable key.
3. Generate the server secret and register its hash in the database:
   ```bash
   openssl rand -hex 32
   ```
   Put the value in `BRAIN_SERVER_SECRET`, then run in the Supabase SQL editor (replace HASH with `printf %s "<secret>" | sha256sum`):
   ```sql
   insert into private.server_secret (secret_sha256) values ('HASH')
   on conflict (id) do update set secret_sha256 = excluded.secret_sha256;
   ```
4. `pnpm dev` → http://localhost:3000

## Supabase project settings (dashboard, once per project)

- **Migrations:** apply `supabase/migrations/*.sql` in order (SQL editor or `supabase db push`).
- **Authentication → Email templates:** in both **Magic Link** and **Confirm signup**, show the code `{{ .Token }}` (copy `supabase/templates/login-code.html`). Login uses 6-digit codes, not links.
- **Authentication → Providers → Email:** keep email enabled; OTP expiry 600 s recommended.
- **Before inviting real staff:** configure custom SMTP (built-in email only reaches Supabase team members and is heavily rate-limited).
- **First admin:** create a workspace and invite yourself (SQL editor):
  ```sql
  with w as (insert into public.workspaces (name, settings) values ('TotalCare', '{"ai_monthly_cap_egp": 3000}') returning id)
  insert into public.invitations (workspace_id, email, role, display_name)
  select id, 'you@company.com', 'admin', 'Your Name' from w;
  ```
  Then log in with that email. Further members are invited from **Settings** in the app.

## AI (optional)

Without `AI_API_KEY` the app runs in **manual mode**: "سجل معلومة: …" / "note: …" saves a draft note; other AI features say they are unavailable.
To enable, set `AI_PROVIDER`, `AI_BASE_URL` (OpenAI-compatible `/v1` endpoint), `AI_API_KEY`, `AI_MODEL` and **both** prices (USD per million tokens). Missing prices = AI stays off, so cost can always be tracked. Each call reserves budget first (`ai_budget`, monthly cap from `workspaces.settings.ai_monthly_cap_egp`), then records actual tokens and cost in `ai_usage`.

## Testing

| Command | What | Needs |
|---|---|---|
| `pnpm test` | unit tests | nothing |
| `pnpm test:db` | RLS, idempotency, invitations, budget ledger | local PostgreSQL (default `postgresql://postgres@127.0.0.1:54329/postgres`, override `TEST_DATABASE_ADMIN_URL`) |
| `pnpm test:e2e` | browser journeys on a production build | `pnpm build` first; `.env.local` pointing at **staging** with synthetic users and `E2E_PASSWORD` |
| `pnpm check:secrets` | no server secret in the browser bundle | `pnpm build` first |
| `pnpm verify` | all of the above except e2e | |

E2E uses synthetic `@example.test` accounts with passwords (real users have none) and `/api/test-login`, which exists only when `E2E_TEST_LOGIN=true`. **Never set that in production.**
In proxied environments run e2e with `NODE_USE_ENV_PROXY=1`; to reuse an installed Chromium set `PW_CHROMIUM_PATH`.

## Deploying (Vercel)

Import the repo at vercel.com/new, then set environment variables: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `BRAIN_SERVER_SECRET` (and AI variables if used). Add the Vercel URL to Supabase **Authentication → URL configuration → Site URL**. Commercial use requires Vercel Pro.
