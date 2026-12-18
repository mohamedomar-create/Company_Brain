# Company Brain

Private conversational operating layer for TotalCare Egypt (pilot). Each employee has one private chat with the Brain in Egyptian Arabic or English; the Brain remembers, organizes and follows up.

**Status:** M1 (chat + foundation) built — see `docs/PROGRESS.md`.
Docs: `docs/SPEC.md` (product contract) · `docs/M0-PLAN.md` (architecture) · `docs/DECISIONS.md` · `docs/PROGRESS.md`.

## Stack

One Next.js app (pages + API) · one Supabase project (Postgres, Auth) · Railway hosting · optional single AI provider.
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

Without `AI_API_KEY` the app runs in **manual mode**: "سجل معلومة: …" / "note: …" saves a note, questions and "ابحث: …" / "search: …" list matching saved knowledge (or say nothing is recorded); other AI features say they are unavailable.
To enable, set `AI_PROVIDER`, `AI_BASE_URL` (OpenAI-compatible `/v1` endpoint), `AI_API_KEY`, `AI_MODEL` and **both** prices (USD per million tokens). Missing prices = AI stays off, so cost can always be tracked. Each call reserves budget first (`ai_budget`, monthly cap from `workspaces.settings.ai_monthly_cap_egp`), then records actual tokens and cost in `ai_usage`.

## Testing

| Command | What | Needs |
|---|---|---|
| `pnpm test` | unit tests | nothing |
| `pnpm test:db` | RLS, idempotency, invitations, budget ledger, knowledge search/corrections, retrieval benchmark (prints `KNOWLEDGE_BENCHMARK`) | local PostgreSQL (default `postgresql://postgres@127.0.0.1:54329/postgres`, override `TEST_DATABASE_ADMIN_URL`) |
| `pnpm test:e2e` | browser journeys on a production build (Playwright builds into `.next-e2e`) | `.env.staging` pointing at the **staging** Supabase project, with synthetic users and `E2E_PASSWORD` |
| `pnpm check:secrets` | no server secret in the browser bundle | `pnpm build` first |
| `pnpm verify` | all of the above except e2e | |

**Tests never touch production.** `lib/test-target.ts` lists the production and staging Supabase project refs. `playwright.config.ts` loads `.env.staging` and refuses to start when `NEXT_PUBLIC_SUPABASE_URL` is the production project (or anything that is not staging or localhost); the app also forces `E2E_TEST_LOGIN` off when it is pointed at production. If your shell already exports the production URL (cloud sessions do), load staging first:

```bash
set -a && . ./.env.staging && set +a && PW_CHROMIUM_PATH=/opt/pw-browsers/chromium pnpm test:e2e
```

**Cleaning test data:** `scripts/cleanup-test-data.sql` finds `@example.test` accounts, workspaces that only they belong to, and notes/messages/opportunities/tasks they made or that carry a test marker. Paste it into the Supabase SQL editor: by default it only **reports** what it would delete. To delete, change `'false'` to `'true'` on its first line and run it again. Superseded real notes are restored to current when the test correction above them is deleted.

E2E uses synthetic `@example.test` accounts with passwords (real users have none) and `/api/test-login`, which exists only when `E2E_TEST_LOGIN=true`. **Never set that in production.**
In proxied environments run e2e with `NODE_USE_ENV_PROXY=1`; to reuse an installed Chromium set `PW_CHROMIUM_PATH`.

## Deploying (Railway)

Production runs on **Railway** and deploys from GitHub automatically.

| | |
|---|---|
| Railway project | `company-brain` → environment `production` → service `Company_Brain` |
| Source | GitHub `mohamedomar-create/Company_Brain`, branch **`main`** (Railpack builder, `pnpm build` / `pnpm start`) |
| Public URL | https://companybrain-production-59e4053e.up.railway.app |
| Database | Supabase project `Company_Brain` (`eqtdzyjujpyfremoojir`, eu-west-1) |

Every merge into `main` triggers a new deploy. Changing a variable in Railway also redeploys.

**Service variables** (Railway → `Company_Brain` → Variables). Type secret values there; never in chat or in the repo.

| Variable | Kind | Notes |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | public | `https://eqtdzyjujpyfremoojir.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | public | `sb_publishable_…` from Supabase → Project Settings → API Keys |
| `BRAIN_SERVER_SECRET` | **secret** | ≥ 24 chars; its SHA-256 must match `private.server_secret` (see Local setup step 3). Rotating it: set the new value in Railway **and** update the hash in Supabase |
| `AI_FX_EGP_PER_USD`, `AI_MAX_OUTPUT_TOKENS`, `AI_TIMEOUT_MS` | config | defaults `54`, `500`, `20000` |
| `AI_PROVIDER`, `AI_BASE_URL`, `AI_MODEL`, `AI_PRICE_INPUT_USD_PER_M`, `AI_PRICE_OUTPUT_USD_PER_M`, `AI_PRICE_VERSION` | config | only when AI is enabled |
| `AI_API_KEY` | **secret** | only when AI is enabled |

`NEXT_PUBLIC_*` values are built into the browser bundle, so a change to them needs a redeploy (Railway does this automatically). `E2E_TEST_LOGIN` must **not** be set in the Railway production environment (the app ignores it there anyway).

If a required variable is missing, the app shows a setup page listing it instead of failing with a 500.

**Supabase side:** Authentication → URL Configuration → **Site URL** = the Railway URL above.

**Staging** (for automated tests and previews; never real staff data):

| | |
|---|---|
| Database | Supabase staging project (`xcphcrgmcvoddphaorpi`) — same migrations as production |
| Railway | project `company-brain` → environment `staging`, https://companybrain-staging.up.railway.app, deploys from the current phase branch (same service, its own variables: staging Supabase URL and key, its own `BRAIN_SERVER_SECRET`, `E2E_TEST_LOGIN=true`) |
| Local file | `.env.staging` (git-ignored) with the same values plus `E2E_PASSWORD` |

**New Railway project from scratch** (e.g. a staging copy): Railway → New Project → Deploy from GitHub repo → pick this repo and branch → add the variables above → Settings → Networking → Generate Domain → put that URL in the Supabase Site URL.

## Development workflow

- `main` is protected (GitHub ruleset `protect-main`): no direct pushes, no force pushes, no deletion. Changes arrive through a **pull request** (0 approvals required).
- Work happens on a feature branch (Claude Code sessions use `claude/...`), then a pull request into `main` → merge → Railway deploys.
- Database changes: add a new file `supabase/migrations/<timestamp>_<name>.sql` and apply it to Supabase in the same change. The file's timestamp must equal the version Supabase records (`supabase_migrations.schema_migrations`), so `supabase db push` and the migration list stay in sync. Applying through the Supabase connector records its own timestamp: rename the file to that version afterwards.
- Apply a new migration to **staging first**, run the tests there, then apply it to production after the pull request is merged (with the owner's go-ahead).
- `.env.local` may point at production for manual checks only. Scripts and automated tests use `.env.staging`.
