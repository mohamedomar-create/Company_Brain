# Progress

| Milestone | Status | Notes |
|---|---|---|
| M0 Plan | Approved 2026-12-08 (A–F accepted) | `docs/M0-PLAN.md` |
| M1 Chat + foundation | **Approved 2026-12-16** (owner tested on phone, production) | See below |
| M2 Knowledge memory | **Approved 2026-12-16** (owner tested on phone, production) | See below |
| M3 Work engine | **Built and deployed, waiting for owner test** | See below |
| M4 Follow-up + workflows | Not started | |
| M5 Media + hardening | Not started | |

## Product lines (2026-12-17)

- Dashboard «خطوط المنتجات» (ADR-033): opportunities about the same product are grouped automatically across team members and customers, each with stage bar, open count, units, value per currency, unpriced count, customers and people, the opportunities and related notes. The briefing names the largest open line. Admins can save an automatic group as a product.
- Checks run: typecheck, lint, unit 140/140, DB 64/64, build, check:secrets. Screenshot from sample data reviewed.
- M3 stage move: still not in the database as of this entry (no stage request reached the server after the fix was deployed).

## Fix + week report (2026-12-17)

- Owner's stage move did not save: both opportunities had no next action, which every open stage after «فرصة جديدة» requires (`next_action_required`), and the stage form had no field for it. The stage form now carries the next action and date; the action saves them first, then moves the stage. No database change.
- Managers and admins now land on the dashboard after login (`/`); employees still land in the chat.
- Dashboard «تقرير الأسبوع»: per person, the notes, new opportunities and finished tasks of the last 7 days, with a print button (print layout hides the menu and buttons).
- Checks run: typecheck, lint, unit 139/139 (new `work-actions.test.ts`, week report test), DB 64/64, build, check:secrets.

## UI pass + executive dashboard (2026-12-17, branch `claude/ui-dashboard-1797521831`)

- New design system (`app/globals.css`) and shell: side rail / phone bottom tabs, icons, IBM Plex Sans Arabic. Chat welcome with example prompts; My work rebuilt as calm lists (tick to finish, one action per row, the rest under «المزيد»); Knowledge, Admin and Login restyled.
- `/dashboard` (ADR-032): briefing, «محتاج قرارك» with inline actions (reschedule/cancel tasks, move/edit opportunities, publish notes, assign a task), pipeline, team table, groups by customer and product, notes by type, 8-week activity. `/manage` redirects here. Pure calculations in `lib/dashboard/build.ts`.
- No database change.
- Checks run 2026-12-17: typecheck, lint, unit 135/135 (new `dashboard.test.ts`, `dashboard-page.test.ts` renders the page from sample data), DB 64/64, `next build`, `check:secrets` all passed. Local `next start`: `/login` 200, `/dashboard` and `/manage` redirect to login when signed out. Screenshots reviewed at 1280px and 390px (Arabic and English) from sample data, not production.
- Not yet verified: the live pages with real data (needs owner login after deploy).

## M3 — what was built

- Migration `20261216210932_work_engine.sql`, applied to Supabase on 2026-12-16 (checked after applying: all 18 functions are identical to the tested ones by hash; the 5 new tables have RLS on, are read-only for members and closed to anonymous users):
  - Directory: `accounts` (customers) and `products` with aliases; duplicate names (after Arabic normalization) return the existing entry. `match_directory()` finds names/aliases as whole words, longest first.
  - `opportunities` (stage identified → qualified → quotation → negotiation → won/lost, value only with a currency, next action or a reason for none) and `tasks` (pending acknowledgment when assigned by a manager, open, in progress, done, cancelled; `due_on` null = unscheduled).
  - `pending_actions`: one open clarification per user, claimed once.
  - Every change is a function with explicit permission checks, optimistic versions and an event row; tables are read-only to the app (RLS: owner, same-department manager, admin).
  - `pipeline_summary()`: open opportunities per stage and currency; unknown values counted, never summed.
- Chat (no AI needed):
  - `فرصة: مستشفى النيل محتاجة ١٠ أجهزة BiPAP، وهتابع معاهم يوم الخميس` → opportunity (quantity 10, value unknown) + follow-up task on Thursday's date.
  - `مهمة: …` / `فكرني …` / `remind me …` → task; the date words are removed from the title and resolved in Cairo time. A weekday equal to today asks "today or next week?".
  - Unknown or ambiguous customer → question with buttons (or type the name → new customer). Nothing is saved until answered.
  - `مش ١٠ أجهزة، هما ٦` → corrects the opportunity shown in the last reply (or your only open one with that quantity; several → buttons).
  - `مهامي`, `فرصي المفتوحة`, `مين عنده مهام متأخرة؟` → lists from the database (permissions apply).
  - Free text without the AI (e.g. the spec's `مستشفى النيل محتاجة ١٠ أجهزة BiPAP وعرض سعر الخميس`): if it names a known customer or holds a quantity, price or date, buttons ask: opportunity / task / note / no.
- With an AI provider (none yet): the model may propose an opportunity or task; the server keeps only names, numbers and date words that appear in the message, and asks when unsure.
- New screens: **شغلي** (tasks grouped: waiting for acknowledgment, overdue, today, upcoming, no date; buttons acknowledge/start/done/cancel/reschedule; opportunities with stage moves and edits; add forms) and **متابعة الشغل** for managers/admins (pipeline per currency, overdue tasks, opportunities without update for 14 days or with a passed next-action date). Admin page: **العملاء والمنتجات**.

## M3 gate — actual results (2026-12-16)

| Gate item | Evidence | Result |
|---|---|---|
| One mixed Arabic message creates the intended records exactly once | DB: replaying `create_opportunity` 3× → 1 opportunity + 1 follow-up task. Unit: the spec message → 1 opportunity (value null) + Thursday task; a second tap → no second record | ✅ local · ⏳ on Supabase |
| Ambiguous account produces a draft, nothing committed | Unit: unknown / two matching customers → `pending_actions` question with buttons, no `create_opportunity` call; forged or stale button → refused | ✅ |
| Unauthorized actions blocked | DB: colleague / other workspace / anonymous cannot read or change; direct table writes denied; stale version, invalid stage moves, closing without outcome rejected | ✅ |
| Unknown monetary values not zero | DB: value requires currency, null stays null; unit: price without currency → null; AI-proposed price not in the message → dropped | ✅ |
| Totals accurate | DB: `pipeline_summary` = 350,000.50 EGP · 2,000.00 USD · 2 without value (exact fixture) | ✅ |
| Correction keeps history | DB: quantity 10 → 6 writes an event with before/after; unit: `مش ١٠ أجهزة، هما ٦` updates the shown opportunity with its version | ✅ |

Test counts: unit 126/126 · DB 64/64 · lint clean · typecheck clean · build OK · check:secrets OK.
Not run: e2e and the new screens in a browser (local tests use plain Postgres, not a full Supabase stack; no `E2E_PASSWORD` in this session). The natural-language path is tested only with a mocked model (no AI provider is configured).

## M3 manual test walkthrough (owner, after the migration is applied)

1. **الإعدادات → العملاء والمنتجات**: add customer `مستشفى النيل` (other names: `النيل`) and product `BiPAP`.
2. Chat: `فرصة: مستشفى النيل محتاجة ١٠ أجهزة BiPAP، وهتابع معاهم يوم الخميس` → reply with an opportunity card (quantity 10, no value) and a task card with the coming Thursday's date.
3. Chat: `مش ١٠ أجهزة، هما ٦` → "عدلت الكمية … من 10 لـ 6".
4. Chat: `فرصة: مستشفى الشفا محتاجة ٣ أجهزة أكسجين` → "لأنهي عميل؟" → type `مستشفى الشفا` → new customer + opportunity.
5. Chat: `مستشفى النيل محتاجة ١٠ أجهزة BiPAP وعرض سعر الخميس` (no prefix) → buttons → **سجلها فرصة**.
6. Chat: `فكرني أبعت العرض بكرة`, then `مهامي` → summary with "النهارده / متأخرة / من غير ميعاد".
7. **شغلي**: tap **ابدأ** then **خلصت** on a task; move the BiPAP opportunity to **عرض سعر** (allowed: its follow-up is the next action), then to **اتكسبت** with an outcome (asks to confirm).
8. **متابعة الشغل**: pipeline shows totals per currency and "without a value" counts.

## M2 — what was built

- Migration `20261216130048_knowledge_memory.sql`, applied to Supabase on 2026-12-16 (checked after applying: the 26 existing notes are indexed, the search function runs, and anonymous users can't call it):
  - Arabic/English search normalization (`private.normalize_search`, `private.search_terms`), `pg_trgm` index, `search_knowledge()` (current versions only, own drafts + published, ≤5 results, abstains when most terms don't match).
  - Corrections as new versions (`correct_knowledge`, `knowledge_history`), review (`review_knowledge`: publish, verify/unverify, approve policy, archive). Every change writes an event.
  - Capture rules: employee notes = private drafts; admin notes = published; policies stay drafts until an admin approves.
- Chat: questions are searched first. Found → answer from those records only, with source cards (title, date, draft/verified) linking to the record. Nothing found → "مفيش معلومة مسجلة عن ده". New commands `ابحث: …` / `search: …` and `سجل سياسة: …` / `policy: …`.
- With an AI provider (none yet): a question may get a short written answer from at most 5 snippets; the model must cite only those; otherwise the plain source list is shown. No chat history is sent.
- New screen **المعلومات / Knowledge**: search, recent items, admin review list, item page with badges, history and correction form, admin buttons.

## M2 gate — actual results (2026-12-16, before deploy)

| Gate item | Evidence | Result |
|---|---|---|
| Answer a known question with a real authorized source | DB: search returns published + own drafts with author; unit: Brain answers with source cards, AI answer keeps only cited sources | ✅ local · ⏳ on Supabase after migration |
| Abstain on missing info | Benchmark 11/11 unanswerable questions abstain; unit: no hits → abstain, no AI call | ✅ |
| Reject cross-tenant retrieval | DB: other workspace's items never returned, correction/review across workspaces → not_found | ✅ |
| Correction reflected in answer | DB: after correction search returns the new version, never the old; history shows both | ✅ |
| No whole-history prompt | Unit: answer prompt holds the question + ≤5 snippets (600 chars), no ids, no history | ✅ |
| Retrieval benchmark before vectors | `tests/benchmark/knowledge-retrieval.json` (20 synthetic notes, 40 questions): recall@5 96% (26/27), top-1 93%, abstention 100% (11/11), cross-language 0/2 | ✅ keyword kept (ADR-020) |

Test counts: unit 57/57 · DB 44/44 (incl. benchmark) · lint clean · typecheck clean · build OK · check:secrets OK.
Mutation check: removing the draft filter in search, the "forbidden" checks, or the "superseded" update made 1, 4 and 2 DB tests fail.
Not run: e2e (needs `E2E_PASSWORD` for the synthetic users, not available in this session) and the Knowledge screen in a browser (local tests use plain Postgres, not a full Supabase stack). Both can run now that the migration is applied.

## M2 owner test on production (2026-12-16)

Owner ran the walkthrough on a phone against Railway; every step checked in the production database:

| Step | Evidence (UTC) | Result |
|---|---|---|
| Save a note (admin → published) | `published_created` 20:07 | ✅ |
| Ask about it → answer with source card | reply with `knowledge_source` card 20:07 | ✅ |
| Unknown question → "مفيش معلومة مسجلة عن ده" | 20:08 | ✅ |
| Correct → new version, old one `superseded` | `corrected` 20:09 | ✅ |
| Policy saved as draft, then approved | `draft_created` 20:10 · `approve_policy` 20:14 | ✅ |
| Restore (after an accidental archive) and verify | `restore` · `verify` 20:25 | ✅ |
| Ask again → only the corrected version | 20:25 | ✅ |
| Short keywords (`dpc`, `hospital y`, `فيفو`) after fix #5 | 20:01 | ✅ |

**All gate items passed. M2 approved.** Note: in the test note only the title was corrected to ٩٠; its text still says ٦٠ (data, not a defect).

## M2 fixes from the owner test (2026-12-16)

- Short keyword messages (`dpc`, `hospital y`) now search saved knowledge when no AI provider is configured (PR #5, live).
- The applied copy of `private.normalize_search` had a wrong character range (typed by hand when applying) that also removed the Arabic digits ٠–٩ from the search index. Migration `20261216202058_search_digits_restore.sql` rewrites it with ASCII `\u` escapes and rebuilds the index (applied 2026-12-16; checked: Arabic digits indexed, 0 stale rows); a DB test now fails with the broken rule. Lesson: apply migrations from the file with ASCII-safe escapes, then compare the applied function with the repo.
- Archive now asks for confirmation, and admins can **استرجاع / Restore** an archived item (it returns to published or draft). During the test the corrected note was archived by a mis-tap next to **تأكيد**.

## M2 manual test walkthrough (owner, after the migration is applied)

1. Chat: `سجل معلومة: مستشفى النيل بتدفع بعد ٦٠ يوم` → "سجلت المعلومة ونشرتها للشركة" (you are admin, so it is published).
2. Ask `مستشفى النيل بتدفع بعد قد إيه؟` → the note is shown under **المصادر**; tap it → Knowledge page.
3. Ask `سعر جهاز الرنين كام؟` → "مفيش معلومة مسجلة عن ده".
4. On the item page: **تصحيح المعلومة** → change 60 to 90 → save. Ask the question again → only the 90-day version appears. Open **سجل التعديلات** → both versions.
5. Tap **تأكيد** → badge "مؤكدة".
6. `سجل سياسة: أقصى خصم ٧٪` → "مش هتتطبق غير لما الأدمن يعتمدها". Open it from **المعلومات** → **اعتماد السياسة** → "سياسة معتمدة".
7. Optional, with a second (employee) account: their notes stay drafts, invisible to others until you publish them from **مستنية مراجعة**.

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

## Phase 1 — critical fixes (2026-12-18)

Branch `claude/phase1-critical-1797591613`. Every fix has an automated test that failed before the change and passes after it.

| Item | What changed | Test |
|---|---|---|
| Tests only on staging | Staging Supabase project and Railway `staging` environment; Playwright guard refuses production; app forces `E2E_TEST_LOGIN` off on production; `scripts/cleanup-test-data.sql` (report, then delete). The 3 E2E accounts on production were deactivated | `test-target`, `test-login-guard`, `tests/db/cleanup` |
| One fact per note | Title is made from the text; a correction must change the text; before/after view; mismatch badge for old notes whose title number isn't in the text | `tests/db/facts`, `consistency`, E2E «title-only correction impossible» |
| «مش 45 يوم… 30» | Changes 45 to 30 in the last note or deal mentioned; asks when unsure | `work`, `work-engine`, E2E 45→30 |
| Assistant failures | Every fallback logged with its reason; status in Settings; banner for admins when it is down; reply language = interface language | `ai-failures`, `ai-health`, `brain`, E2E AI-off |
| Publishing rule | One rule in the DB, shown in Settings and after every save; policy edits wait for approval | `tests/db/facts`, `brain` |
| Review count | Dashboard and Knowledge read the same count | `review-count`, E2E count match |

Results: unit 171/171, DB 73/73, E2E 14/14 against staging. Migrations `trusted_facts` and `ai_failures` applied to staging; production waits for the merge and the owner's go-ahead. The cleanup script was run on staging (report, delete, re-seed).

**After merge (owner):** approve applying the two migrations to production; run `scripts/cleanup-test-data.sql` in the production SQL editor as a report first, then with delete on. To turn the assistant on, add the `AI_*` variables in Railway.

## Phase 2 — everyday bugs (2026-12-20)

Branch `claude/phase2-bugs-1797683825`. Each fix has a test that failed before and passes after. Screenshots (375 px, Arabic, staging data): `docs/screenshots/phase2/before-*.png` and `after-*.png`.

| Item | What changed | Test |
|---|---|---|
| 7 One-line answers | Leads with the fact + «مسجلة … ، مؤكدة/غير مؤكدة», keeps only the strongest matches | `brain` (الأمل vs النيل), E2E item 7 |
| 8 Spelling variants | Likely duplicates listed in Settings with «دمج»; merge moves deals and keeps the old name as an alias | `tests/db/work` (variants, merge, admin only) |
| 9 Digits | One system per language everywhere, codes left alone; «، » separator | `format`, E2E digit scan of 5 pages |
| 10 Enter | Enter sends, Shift+Enter new line | E2E item 10 |
| 11–12 Forms | Typed dates in either digit system; errors name the field; no browser bubbles or confirm boxes | `forms` (parser + code scans), E2E items 11–12 |
| 13 Undo | 5-second «تراجع», «خلصت» section, reopen to previous status | `tests/db/work` reopen, E2E item 13 |
| 14 Past dates | «الميعاد ده فات — تحطه النهارده؟» on the form and in chat | `work-engine`, E2E item 14 |
| 15–17 Layout | `dir="auto"` per item, count badges, → back arrow in Arabic | E2E 375 px |
| 18–19 Shortcuts | «فرصي المفتوحة» works; «مهامي النهارده» is today + overdue | `work`, `work-engine`, E2E 18–19 |

Results: unit 190/190, DB 76/76, E2E 23/23 against staging. Migrations `task_reopen` and `directory_merge` applied to staging only.

**After merge (owner):** approve applying `20261219140000_task_reopen.sql` and `20261219140100_directory_merge.sql` to production. Until `task_reopen` is applied, «تراجع» and «رجعها» do not work; until `directory_merge` is applied, the duplicates list in Settings does not appear.

## Phase 3 — workflow (2026-12-20)

Branch `claude/phase3-workflow-1797763267`. Each change has a test that failed before and passes after. Screenshots (Arabic, staging data; phone 375 px, dashboard 1280 px): `docs/screenshots/phase3/before-*.png` and `after-*.png`.

| Item | What changed | Test |
|---|---|---|
| 20 Review queue | Select several and publish/archive; filters by type, author, date; «شبه معلومة منشورة» before publishing | `tests/db/workflow` (bulk, lookalike), `review-queue`, E2E item 20 |
| 21 Provenance | Who confirmed and when, chat source, used in N answers; 90-day «محتاجة تتأكد تاني» | `tests/db/workflow` (confirmer, note_used), `review-queue`, `brain`, E2E item 21 |
| 22 Pipeline | جديدة → اتبعت عرض سعر → اتكسبت/خسرناها with totals; tasks linked to their opportunity | `pipeline`, E2E item 22 |
| 23 Dashboard | Test users out of team figures; «إيه اللي اتغير الأسبوع ده»; product-line counts in Arabic digits | `dashboard-page`, `tests/db/workflow` (week_changes), E2E item 23 and digit scan |
| 24 Members | Invite says what is wrong (email, name, already a member, invitation open); resend code after 60 s; roles explained | `invite`, E2E item 24 |
| 25 Directory | Search, archive/restore customers and products, merge any two | `directory`, `directory-actions`, `tests/db/workflow`, E2E item 25 |

Results: unit 204/204, DB 84/84, E2E 29/29 against staging. Migration `20261220120000_phase3_workflow.sql` applied to staging only.

Not done: the login «ابعت الكود تاني» button is covered by code review only — the browser test does not request real codes, to avoid sending email from tests.

**Order for production (owner approval):** apply `20261220120000_phase3_workflow.sql` first, then merge. The migration only adds columns and functions, and the current `main` runs on it unchanged (the before screenshots were taken that way on staging). The new code needs the new columns, so merging first would break the Knowledge, Work and Settings pages until the migration is applied.

## Phase 4 — redesign (2026-12-22)

Branch `claude/clever-cray-cqut2e`. Screenshots of every page, phone (375 px) and desktop (1280 px), Arabic and English, before (current `main`) and after, all on staging data: `docs/screenshots/phase4/{before,after}-<page>-<phone|desktop>-<ar|en>.jpg` (64 images; pages are login, chat, work, opps, knowledge, item, dashboard, admin).

| Area | What changed | Test |
|---|---|---|
| Design system | `app/tokens.css`: colours (light and dark), 4/8 px spacing, radius, shadows, type scale, motion; nothing hard-coded elsewhere; theme switch (phone setting / light / dark) | `design-tokens` (raw values, undefined tokens, WCAG AA both palettes), `theme` |
| Chat | Sticky composer, Enter sends, voice button (phone's speech-to-text), chips that change with context and when offline, one-line answer + source card (status, date, who), new items as cards with «تراجع» and «تعديل», day separators and times, offline and assistant-down banners saying what still works | `chat-ui`, `tests/db/chat-undo` (undo_chat_item), E2E chat undo and offline queue |
| Knowledge | Search on top, chip filters (status, type, customer), rows with title, one line, badges, date; item page with the fact in large text, status and confidence, history timeline, one «صحح» opening the before/after editor | `knowledge-filters`, E2E knowledge |
| My work | النهارده / متأخرة / الجاية / خلصت; swipe on phones (complete / move to tomorrow), «بكرة» on hover on desktop; completing hides the row at once, with Undo | E2E my work |
| Dashboard | Greeting lists up to 3 things that need the person, then team activity; no test accounts or raw ids | `needs`, E2E dashboard |
| Feedback | 5-second Undo for complete, publish and archive (one or many); confirm dialogs only for irreversible actions; skeleton while a page loads | `tests/db/chat-undo` (undo_review), E2E publish undo, item 12 |
| Installable | Manifest with PNG and maskable icons, service worker (pages offline, never `/api`, wiped at login), offline page; messages typed offline wait on the device and send themselves | `service-worker`, E2E installable and offline |

**Lighthouse** (mobile profile, local production build on staging data, 3 runs each): chat performance 89–94, knowledge 93–94, work 90–98; accessibility 100 on all three.

**Found and fixed by the new tests:** long chats could not scroll; tasks listed by «مهامي» were drawn as new items with Undo; a message typed offline then reloaded waited for a tap instead of sending itself; admins saw the assistant-down banner twice on the chat page.

Results: unit 229/229, DB 90/90, E2E 38/38 against staging. Migrations `20261222100000_phase4_chat_undo.sql` and `20261222100100_phase4_review_undo.sql` applied to staging only.

Not done / limits:
- Lighthouse: chat's lowest run was 89 (below 90 on 1 of 3 runs); the rest are 90 or more. Measured on this build machine, not on Railway.
- Swipe gestures are covered by code review and screenshots; the browser test clicks the same forms the swipe submits.
- Voice notes depend on the phone's browser (Chrome on Android and Safari on iPhone support it; the mic button is hidden where it is not).
- Screenshots show the first screen of each page (the app scrolls inside its frame).

**Order for production (owner approval):** apply the two Phase 4 migrations first, then merge. They only add functions and record two more fields in review events; the current `main` runs unchanged on them.

## Phase 5 — follow-ups (M4) (2026-12-29)

Branch `claude/clever-cray-cqut2e`. Screenshots on staging data, phone (375 px) and desktop (1280 px), Arabic and English: `docs/screenshots/phase5/<screen>-<phone|desktop>-<ar|en>.jpg` (chat for an employee and an admin, requests tab for each, follow-up rules, dashboard) and `notice-phone-<ar|en>.jpg`.

| Area | What changed | Test |
|---|---|---|
| Assignments | «مهمة لأحمد: …» / "task for Sara: …" sends a task to a colleague (managers: their department; admins: anyone); several matching names → choices; the person gets a chat notice with «قبلت», and the sender is told when it is accepted. «قبلت» in chat accepts the waiting task (or asks which) | `followups-chat`, `tests/db/followups`, E2E assign → accept |
| Requests | «طلب: …», «صيانة: …», «تحصيل: …», «فكرة: …» from chat or the new «الطلبات» tab in My Work: for me / waiting for an owner (admins) / mine / closed this week, with start, complete, reject with reason, assign (admin) and «تراجع» for 30 minutes | `followups-chat`, `tests/db/followups`, E2E routing |
| Payment promises | «العميل وعد يحول ٣٠٠ ألف الأحد» asks which customer, then saves a payment promise (amount, date) — said and shown as not money received | `followups-chat` (mandatory case), E2E promise |
| Rules | Settings → «قواعد المتابعة»: summary hour, work days, manager escalation (off by default), days before a deal counts as stale, who receives each kind of request, «ابعتلي ملخص النهارده دلوقتي» | `tests/db/followups` (validation), E2E rules |
| Morning summary | One message per person per work day at the set hour (Cairo), only when there is something; deterministic template, no AI; job claimed with a lease, retried at most 3 times, never posted twice | `tests/db/followups` (hours, Friday, repeat runs, retries, escalation scope) |
| Dashboard | The "needs you" list adds late payment promises, requests waiting on you and (admins) requests with no owner | `needs` |

**Found and fixed by the new tests:** the test-data cleanup script failed on customers used by requests (foreign key); it now removes test requests, frees real requests that test accounts were handling and drops their routes.

Results: unit 269/269, DB 109/109, E2E 42/42 against staging (one Milestone 1 check was narrowed because member names now also appear in the routing dropdowns). Lint, typecheck and secret scan clean. Migration `20261229100000_phase5_followups.sql` applied to staging only, with the `pg_cron` job `company-brain-followups` (every 15 minutes).

Not done / limits:
- Notices are in-app only (chat); no push, email or WhatsApp yet.
- Requests have no approval step (draft → submitted is immediate) and no free-form fields beyond title, customer, amount and date.
- The summary hour is per workspace, not per person.

**Order for production (owner approval):** apply the Phase 5 migration first (it enables `pg_cron` if needed and schedules the job), then merge. It only adds tables, functions and triggers; the current `main` runs unchanged on it. Morning summaries start at 08:00 Cairo on Sunday–Thursday; escalation stays off until an admin turns it on.

## Known limitations / deferred

- No real AI provider yet: free-text interpretation is tested only against a local mock. Choose a provider for benchmarking (Decision D); I will verify current terms and prices before enabling.
- Built-in Supabase email is rate-limited (about 2 emails/hour; hit during the owner test): custom SMTP (Microsoft 365) is needed before inviting staff.
- Same fact sent twice in separate messages still creates two notes (exact retries are deduplicated); corrections are done on the Knowledge page.
- Chat context = current message only. Questions phrased in one language don't find notes written in the other unless an AI provider is on.
- Rate limiting, push notifications, media: later milestones per spec.
