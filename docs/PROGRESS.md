# Progress

| Milestone | Status | Notes |
|---|---|---|
| M0 Plan | Approved 2026-12-08 (A–F accepted) | `docs/M0-PLAN.md` |
| M1 Chat + foundation | **Approved 2026-12-16** (owner tested on phone, production) | See below |
| M2 Knowledge memory | Not started | |
| M3 Work engine | Not started | |
| M4 Follow-up + workflows | Not started | |
| M5 Media + hardening | Not started | |

## M1 — what was built

- Next.js 16 app (RTL Arabic default, English switch, installable manifest), three screens: login (email code), chat, settings (admin).
- Supabase migration `20261208220222_foundation.sql` (renamed from `20261208000001_…` on 2026-12-15 to match the version recorded in Supabase): workspaces, memberships, invitations, conversations, messages, knowledge_items (drafts), events (append-only), ai_budget, ai_usage. RLS read-only for clients; every write is a checked database function.
- Invite-only accounts (trigger on `auth.users`); admin invites/deactivates members in Settings.
- Chat: idempotent send (client key), reload-safe, offline/failed messages kept locally with Retry, deterministic commands (`سجل معلومة: …` / `note: …`, help, quick actions).
- AI adapter (OpenAI-compatible, JSON-schema output), one allowlisted interpretation call, monthly budget reserve → settle with actual tokens, manual mode when no key.
- Applied to staging Supabase (`Company_Brain`, eu-west-1) with synthetic data: workspaces "TotalCare Demo" and "Isolation Test Co", users `e2e-admin-a`, `e2e-emp-a`, `e2e-admin-b` (@example.test), owner invited as admin of TotalCare Demo.

## M1 gate — actual results (2026-12-08)

| Gate item | Evidence | Result |
|---|---|---|
| Login | Email-code UI built; automated tests log in synthetic users by password; uninvited email refused on real Supabase ("Database error saving new user"); owner logged in with the real 6-digit email code on Railway (2026-12-15 23:36 UTC) | ✅ |
| Send, reload, persists | e2e "employee saves a note, reloads…" | ✅ |
| Retry without duplicate | DB test (3× same key → 1 row) · e2e (3× POST → 1 message, 1 reply) · e2e offline → reload → retry → 1 message | ✅ |
| Isolation | 18 DB tests incl. cross-workspace, other user, anon, direct writes, deactivated user · API check on real Supabase · e2e workspace B | ✅ |
| Actual cost log | Mock provider through the real app → `ai_usage` on staging: 812 in / 64 out tokens, cost 0.005767 EGP, reservation released | ✅ plumbing · ⏳ real provider not chosen (Decision D) |
| No secrets client-side | `pnpm check:secrets` on production build | ✅ |
| RTL phone layout | e2e 360 px: no horizontal scroll, header controls on screen; screenshots in `docs/screenshots/` | ✅ (real-device check is M5) |

Test counts: unit 22/22 · DB 18/18 · e2e 9/9 · lint clean · typecheck clean · build OK.
Mutation check: weakening the messages RLS policy and the budget cap made 3 DB tests fail (tests do detect breakage).

## Manual test walkthrough (owner)

1. In the Supabase dashboard (Company_Brain project) → Authentication → Email templates: add `{{ .Token }}` to **Magic Link** (see README). Otherwise the email has only a link, not the code.
2. Run the app (local or Railway), open `/login`, enter your email → you receive a 6-digit code → log in. You are admin of "TotalCare Demo".
3. Chat: tap **سجل معلومة**, finish the sentence, send → reply "حفظت المعلومة دي كمسودة" with a card. Reload: still there.
4. Type a normal question → "المساعد الذكي مش متاح دلوقتي…" (manual mode, no AI key yet).
5. Turn on airplane mode, send a message → "ماتبعتتش · إعادة المحاولة". Turn network on, tap Retry → one reply.
6. **English** in the header → layout flips to LTR; **عربي** switches back.
7. **الإعدادات** → AI budget panel, members list, invite form. Invite a colleague with a real email; they log in with their code (needs custom SMTP for non-team emails).

## M1 owner test on production (2026-12-16)

Owner ran the walkthrough below on a phone against Railway (https://companybrain-production-59e4053e.up.railway.app): login with email code, save a note + reload, manual-mode reply, offline send → retry (one reply), Arabic/English switch, Settings (budget, members, invite form). **All steps passed.** M1 approved.

Fixed on the way:
- Hosting moved to Railway (ADR-019); `main` protected, deploys on merge.
- Login emails contained a link, and Site URL was `localhost:3000`, so clicking it never reached the app. Supabase Auth now: Site URL = Railway URL, Magic Link + Confirm signup templates show `{{ .Token }}`, OTP expiry 600 s.
- Migration file renamed to the version recorded in Supabase (content identical).
- `BRAIN_SERVER_SECRET` regenerated; set on Railway, hash updated in `private.server_secret`.

## Fix after first Vercel deploy (2026-12-08)

- Symptom: every page returned "Internal Server Error" on Vercel. Cause: the deployment had no environment variables, and the Supabase client throws when URL/key are missing. (The earlier failed build was commit 28852cf, which had only docs.)
- Fix: missing settings now show a bilingual "Setup needed" page listing the variable names (never values); `/api/chat` answers 503 `not_configured`. Verified locally with no env: `/`, `/login`, `/chat`, `/admin` → 200 setup page. Unit tests 25/25, e2e 9/9 with env.

## Known limitations / deferred

- No real AI provider yet: free-text interpretation is tested only against a local mock. Choose a provider for benchmarking (Decision D); I will verify current terms and prices before enabling.
- Built-in Supabase email is rate-limited (about 2 emails/hour; hit during the owner test): custom SMTP (Microsoft 365) is needed before inviting staff.
- Same fact sent twice in separate messages creates two drafts; duplicate/correction handling is M2.
- Chat context = current message only (no history yet); M2 adds bounded retrieval.
- Rate limiting, push notifications, media: later milestones per spec.
