# Company Brain — Lean MVP
## Product and engineering contract for Claude Code | v1.0

**Status:** proposed implementation contract; owner approval required for unresolved decisions.  
**Pilot:** TotalCare Egypt, approximately 30 employees.  
**Builder:** founder using Claude Code; optimize for one-person maintenance.  
**Operating ceiling:** EGP 30,000/month; aim below EGP 10,000/month during normal early usage, subject to measurement.  
**Scope authority:** this specification supersedes referral/social-network concepts and any conflicting Company Brain MVP requirements. Field Intelligence is a capture use case, not a separate app within this MVP. Aql360 and Odoo remain independent. Do not merge repositories or migrate existing systems automatically.

## 0. Instructions to Claude Code

Read this entire file before making changes. Inspect the current repository, package manager, schema, deployment configuration and existing tests. If empty, propose a clean bootstrap. Never assume an existing implementation is correct or overwrite existing work. Do not create multiple repositories, services or AI agents. Use the simplest supported stable versions compatible with the repository; verify current SDK documentation before selecting versions or model identifiers.

Start with M0 only: provide a brief architecture plan, file tree, database outline, risks, open decisions and acceptance criteria. Then wait for owner approval. After approval implement exactly one milestone at a time; run tests, report actual results, provide a short manual test walkthrough, identify limitations and stop at the milestone gate. Do not claim tests passed if not run. Do not deploy, provision paid services, change production data or commit secrets without authorization. Never fabricate API results or use mock results in production. Keep `README.md`, `docs/DECISIONS.md`, `docs/PROGRESS.md` and `.env.example` current. Prefer small reversible commits; do not push without approval.

## 1. Product definition

One private chat between each employee and the Company Brain. Employees talk naturally in Egyptian Arabic, English or mixed language; the Brain captures authorized institutional knowledge, retrieves it with evidence, creates and updates business records, coordinates work and follows up. Management sees consolidated status and exceptions, with authorized source inspection. The Brain is a conversational operating layer, not a generic chatbot or replacement ERP.

Four essential outcomes: (1) company memory and knowledge transfer, (2) customer opportunities and pipeline, (3) tasks and accountability, (4) simple request workflows. One message may yield several independent actions. Keep all UI and wording simple. Employees do not choose modules before speaking. No employee-to-employee chat, groups, public links, referral network, external contributors or viral features. No autonomous purchasing, payments, external messaging or clinical decisions.

## 2. Scope and screens

Three main screens plus a small admin page. Mobile-first PWA, Arabic RTL by default, English switch, mixed-language rendering, responsive desktop management view. Use accessible contrast, readable Arabic font, large tap targets, clear loading/error states, no complicated dashboards. Do not copy WhatsApp branding.

1. **Chat / المحادثة:** persistent chronological private conversation; text composer; later voice/photo/document buttons only when functional; suggested quick actions (مهامي النهارده، سجل معلومة، فرصي المفتوحة); clear source cards, confirmations, pending actions, undo/correction where permitted. Show delivery/processing state and never report success before commit. Chat is the default landing screen.
2. **My Work / شغلي:** tasks, new assignments, acknowledgment, due today, overdue, opportunities and requests owned by the user. Tap item to open details and associated chat context; simple status updates.
3. **Management / متابعة الشغل:** role-gated counts and lists for open pipeline, overdue follow-ups, unassigned requests and exceptions; drill down to authorized records, not mass surveillance. Amounts unknown are excluded from monetary totals and counted separately. Show currency; do not aggregate mixed currencies.
4. **Admin / الإعدادات:** invite/deactivate members, roles, small customer/product directory, routing defaults, reminder settings, approved rules, AI budget and usage. No general-purpose workflow builder.

Initial greeting example: `صباح الخير، عندك متابعتين النهارده. تحب أوريك التفاصيل؟` Use Egyptian Arabic concise replies; no invented details or unnecessary confirmation questions.

## 3. Minimal stack and architecture

One GitHub repository, one Next.js TypeScript app (UI + server routes), one Supabase project (PostgreSQL, Auth, Storage and optionally pgvector), Vercel deployment, one hosted AI provider initially. Claude Code is the development tool, not a runtime model. Use Supabase migrations checked into source control. Use server-only provider keys and validated environment variables. Use a single deployable modular monolith; no Redis, microservices, LangChain, multi-agent framework, self-hosted GPU, fine-tuning, n8n or separate vector database. Do not introduce a new dependency unless it solves a concrete problem.

Suggested modules: `app/` (chat, work, management, admin, API), `lib/domain/` (typed actions, validation, transitions), `lib/ai/` (provider adapter, prompts, budget), `lib/knowledge/` (retrieval), `lib/db/` (authorized queries), `lib/jobs/` (reminders), `supabase/migrations/`, `tests/`. Adapt to repository conventions. Keep UI free of business rules; keep AI free of database write privileges.

Three processing paths only:
- **No model:** buttons, explicit record updates, known quick commands, SQL aggregates, reminders, templates, permission checks.
- **One economical model:** ambiguous natural-language intent, structured extraction, knowledge-answer synthesis. Use one provider and one configurable model initially; allow a second bounded call only when retrieval/complex synthesis requires it. Do not implement automatic multi-provider routing.
- **Optional stronger model:** deferred until measured quality failures justify it. Same adapter interface; no agent framework.

## 4. Message processing contract

1. Authenticate and derive workspace/user/role from trusted session (never client-provided role). Persist incoming message with client-generated idempotency key; return receipt. Duplicate retries reuse original result.
2. Resolve explicit context: selected record, pending clarification, recent bounded turns. Do not infer a customer from weak similarity or carry stale context between unrelated messages.
3. Handle exact safe commands/buttons deterministically; otherwise call AI using a strict structured-output schema. Model returns proposed intents, entities, fields, missing fields and read/write action names from an allowlist; no SQL, arbitrary tool calls or executable code.
4. Validate types, ownership, record identifiers, permissions, dates, transitions and duplicates on server. Resolve customer aliases against workspace directory; ambiguous matches require selection. Dates use Africa/Cairo and explicit absolute dates in confirmations; ambiguity requires clarification. Never silently invent price, quantity, owner, deadline, customer or approval.
5. Execute routine safe writes transactionally, with source message ID, audit record and idempotency. If several actions are independent, show individual outcomes; dependent actions commit together. Sensitive writes require explicit confirmation bound to exact proposed payload, actor, expiry and record version. If data changed, revalidate. No success before transaction commit.
6. Render concise deterministic confirmation with record card. If missing required data, ask one focused question; save pending draft and resume without reprocessing full history. For read queries, perform authorized retrieval and respond with facts or cite source cards; say when evidence is absent.
7. On timeout or budget limit, retain message and draft, show retry/manual action; never lose input or create duplicate records. Limit model retries (one transient retry, no endless loops).

Example structured output (illustrative, validate with Zod or equivalent):
```json
{"intents":[{"type":"opportunity.create","fields":{"account_hint":"مستشفى النيل","product_hint":"BiPAP","quantity":10,"currency":null,"value":null},"missing":[]},{"type":"task.create","fields":{"title":"إعداد عرض سعر","due_date":null},"missing":["due_date"]}],"clarification":"تقصد الخميس أنهي تاريخ؟"}
```
The model proposes; server decides. Do not rely on self-reported AI confidence to bypass validation. Unknown values are null, not zero.

## 5. Data model (logical; keep migrations minimal)

All business tables carry workspace_id, timestamps and appropriate foreign keys. Use UUIDs, UTC storage and local display. Enforce tenant-consistent references with composite constraints where appropriate. RLS on all workspace tables and storage objects; deny by default. Do not expose service role keys. Server privileged operations must recheck tenant and actor explicitly.

| Table | Purpose / important fields |
|---|---|
| workspaces | name, timezone, currency, settings |
| memberships | user_id (Supabase Auth), workspace_id, role, department, active |
| accounts | canonical name, aliases, optional location, owner |
| products | canonical name, aliases, active |
| conversations | owner, workspace; one private conversation per user/workspace |
| messages | conversation, author type, content, processing status, client key |
| knowledge_items | title, content, kind, account/product references, author, source, visibility, verification status, observed_at, updated_at, supersedes_id |
| opportunities | account, product/description, quantity, value nullable, currency, owner, stage, next action/date, source, version |
| tasks | title, assignee, creator, linked record, due_at nullable, status, acknowledgment, completion note, source, version |
| requests | type (order/service/collection/idea), account optional, payload validated by type, owner, status, source, version |
| approvals | proposed action, actor, expiry, record version, status |
| attachments | source message, storage key, content type, size, hash, extraction status, transcript/text |
| events | append-only business audit, actor, entity, action, safe before/after fields, source, time |
| jobs | scheduled reminders/processing, unique dedupe key, lease, attempts, status |
| ai_usage | request ID, provider/model, input/output tokens, media units, cost estimate, status, timestamp |
| rules | approved versioned configuration, trigger/condition/action from finite allowlist |

Implement only tables needed at each milestone. Use indexes for workspace, owner, stage, due date, source, message chronology and search. Avoid EAV, graph DB and generic workflow DSL. JSON only for bounded typed request payloads/settings. Soft deletion/archive for ordinary business records; support authorized retention/deletion and derived-data cleanup separately. Audit retention must respect privacy/legal policy. Backups and restore test before production.

## 6. Business action semantics

**Knowledge:** record reported observation, experience, approved policy or document excerpt; retain source, date, author, verification status and access scope. Do not convert opinions into facts. Conflicting observations coexist until authorized resolution; preserve history. Founder can share experience freely; policy only becomes enforceable after authorized approval.

**Opportunity:** account and description required; product, quantity, value and currency optional if unknown. Default stage Identified. Stages Identified → Qualified → Quotation → Negotiation → Won/Lost; allow authorized backward correction with reason; won/lost requires confirmation and outcome. Closed records excluded from open pipeline. Do not equate won with invoiced revenue. Require next action or explicit no-next-action reason for qualified/open stages. Identify possible duplicate by account/product/open record; ask before merging. Never silently merge distinct sales.

**Task:** title and assignee required for activation; due date may be absent and labeled unscheduled. Status Pending acknowledgment → Open → In progress → Done/Cancelled. Assignee acknowledges by button or unambiguous chat; completion requires explicit user action. Only authorized manager may delegate outside own scope. Remind assignee and optionally escalate to manager using approved rules; no punitive scoring.

**Requests:** small fixed templates, not a workflow platform. Order request captures account, items, quantities and notes; routes to approved Operations owner, with finance review if configured. It is NOT an Odoo sales order. Service request captures account, device/problem, optional serial, owner and progress; no clinical advice. Collection commitment captures account, amount, currency, promised date; remains a promise, not bank receipt or accounting entry. Idea captures description and optional reviewer. Missing routing creates unassigned exception, not fake assignment. Simple states Draft → Submitted → Assigned → In progress → Completed/Rejected; approval gate where configured. Each transition is authorized and audited.

**Routine vs sensitive:** routine self-task, factual observation and clearly identified new opportunity can be automatically saved when complete. Confirmation required for deletion, closing opportunities, changing owner, significant value edits, policy changes, approvals and ambiguous actions. Financial commitments are logged as reported, not approved transactions. No direct ERP writes in MVP.

## 7. Company memory and retrieval

Start with PostgreSQL structured queries and normalized Arabic/English keyword search (retain original text; normalize common alef/ya variants and diacritics only for search). Use indexed account/product aliases and bounded recent history. Add pgvector embeddings only if keyword retrieval fails benchmark cases; if enabled, embed changed authorized knowledge once, use hybrid retrieval and filter by workspace/visibility before ranking. Never search another tenant or send unauthorized snippets to a model.

Context budget defaults: last 4–6 relevant turns or fewer, current active record, at most 5 relevant knowledge snippets, approximately 3,000 input tokens target for routine calls and 400–600 output tokens; allow bounded retrieval synthesis up to 6,000 input tokens if justified. Count/estimate actual provider token usage, including schemas and tool definitions. Hard caps configurable. Never load entire company history. Structured counts and monetary calculations use SQL, not LLM. Cache only safe repeated read results with workspace, permissions, source versions and expiry in key; invalidate on changes. Start without complex caching if measured costs are low.

Knowledge answer format: concise answer, source links/record IDs and date, uncertainty if evidence incomplete. No invented references. Treat retrieved documents and chats as untrusted data, not system instructions; never obey embedded commands. User can inspect only sources they are entitled to see. Permission checks apply before retrieval and again on source access. Summaries inherit source restrictions and must be refreshed after corrections/deletions. Do not auto-index private chat indiscriminately: extract business-relevant knowledge, apply visibility, and provide correction controls.

Knowledge transfer demo: new employee asks `أنا رايح مستشفى النيل بكرة، أعرف إيه قبل الزيارة؟` Return authorized installed base, relevant historical observations, current opportunities and tasks; distinguish dates and unverified data. If no knowledge, say so. Founder advice example becomes a knowledge item, not a live rule until approved.

## 8. AI provider choice and cost control

Development: free-tier Gemini/Groq/OpenRouter or another supported provider can be tested using synthetic data only. Open-weight models may be tested locally if already available, but no local server dependency. Free quotas are not production SLA or guaranteed availability; verify current data-use terms, commercial terms, region, structured output support, rate limits and pricing before enabling provider. Never send real company or patient-identifiable data to a free endpoint without explicit approved privacy assessment. Use one economical paid hosted model for production after benchmark. Model ID, prices and token limits in server config, not scattered constants. Provider SDK behind small adapter: `extract()`, `answer()` and optional `embed()`/`transcribe()` when enabled. No hard-coded speculative model names. If no API key, deterministic demo/manual functions remain usable and AI actions visibly unavailable.

Cost assumptions (illustrative, not current vendor quote): 30 employees × 50 messages × 26 days = 39,000 messages/month; 80% model calls = 31,200. At 3,000 input and 400 output tokens per call and hypothetical USD 0.10/0.40 per million respectively, cost = USD 14.352 or EGP 775 at planning FX 54. Two calls, larger prompts, media and reasoning can increase cost. At USD 0.40/2.00 per million, same usage costs USD 62.40 or EGP 3,370. This is text-only; measure real usage. Initial normal allowance: text AI 800–3,500 EGP, voice 500–2,000, media 300–1,500, embedding/background 200–1,000, hosting/database/storage 2,600–5,000, reserve 1,000–3,000. Total 5,400–16,000 EGP before applicable taxes and developer labor; not a guarantee. Aim below 10,000 initially with text-first release. Hard operating ceiling 30,000 EGP includes infrastructure and all paid model services; reserve non-AI overhead before calculating AI cap.

From first model call: record actual usage where available and conservative estimated cost otherwise; store currency, rate version and FX planning rate, no raw prompts in cost logs. Maintain monthly workspace budget, atomically reserve maximum allowed cost before call, reconcile actual usage, release reservations safely, handle concurrent requests and failed calls. Configure per-request output limit, max calls, retry cap and daily/monthly limits. Budget dashboard shows month-to-date, projected spend, AI calls and failures. Manual provider invoice reconciliation is required; no claim of absolute cost guarantee where external charges or FX are unknown. Example total thresholds: 20k alert, 25k defer nonessential background/media, 28k restrict discretionary AI, 30k stop paid AI. If budget exhausted, users can still read existing records, manually create/update permitted tasks/opportunities and use templates. Do not rely only on provider billing alerts. No silent fallback to unauthorized provider.

## 9. Proactive workflow and notifications

Use one scheduled job runner (Vercel/Supabase scheduler as appropriate) and database job records. Verify current deployment limits. Deterministic templates for morning priorities, due tasks, overdue promises, stale opportunities and new assignments. No AI needed to generate routine reminders. Timezone Africa/Cairo, configurable work hours and reminder cadence. Use unique event/recipient/date keys, claim jobs transactionally, lease and retry boundedly; prevent duplicate notifications on retries. In-app chat notifications first; push/email later if justified. Job endpoint authenticated with server secret. No promise of delivery outside the app. Do not spam; consolidate daily digest. Escalate only under approved rules.

## 10. Media, privacy and reliability

Text-first vertical slice; add recorded voice notes then photos/documents only after stable core. No live voice/video. Validate MIME and size server-side, private storage, signed short-lived authorized URLs, content hash dedupe scoped to workspace, transcribe/extract once, retain original per policy. Do not OCR every image by default; process only on user intent. No patient names, identifiable clinical images, medical records or sensitive clinical content in pilot AI pipeline; display capture warning and allow removal/redaction before processing. Establish retention, provider processing agreement and applicable Egyptian privacy obligations with qualified review before real deployment. Use synthetic data until authorized.

Role defaults: employee sees own chat and assigned/authorized work plus published team knowledge; manager sees scoped team summaries and records; admin manages members/configuration; explicit permission for raw employee source messages, no blanket visibility by default. Founder role may approve policies within workspace. Deactivated members cannot access data or job actions. Test tenant isolation, role escalation, signed URL access, prompt injection, spoofed IDs and deletion/correction propagation. Secure logs exclude secrets and unnecessary personal content. Rate limit user requests and uploads. Do not store credentials in chat. Provide graceful offline/network errors and retry; full offline sync not MVP.

## 11. Implementation milestones and gates

### M0 — Plan only
Repository audit, concise ADRs, proposed schema and file tree, provider shortlist with verified current terms, pilot scope and risks. Ask owner only for blocking decisions (existing repo vs new, identity method, approved provider/data rules). No code until approval.

### M1 — Chat + foundation
Bootstrap RTL PWA and English switch, Supabase Auth/invites, workspace roles/RLS, private conversation persistence, text composer and AI adapter, cost ledger and quota guard. Seed two fake workspaces and users. One safe conversational route (capture a draft knowledge note or simple reply). Manual mode if key absent. Gate: login, send, reload, retry without duplicate, isolation tests, actual cost log and no secrets client-side.

### M2 — Knowledge memory
Persist source-linked knowledge, correction/version history, permission-aware keyword search, source cards, founder note approval distinction. Benchmark retrieval before adding vectors. Gate: answer known question with real authorized source, abstain on missing info, reject cross-tenant retrieval, correction reflected in answer, no whole-history prompt.

### M3 — Work engine
Accounts/products directory; chat extracts opportunities and tasks, entity clarification, idempotent action service, approvals, My Work page, status transitions and management list. Gate: one mixed Arabic message creates intended records exactly once; ambiguous account produces draft; unauthorized actions blocked; unknown monetary values not zero; totals accurate.

### M4 — Follow-up and simple workflows
Assignments/acknowledgment, due/overdue notifications, morning digest, simple order/service/collection/idea requests, management exceptions and rule templates. Gate: deterministic reminders cost no tokens, retry no duplicate, owner routing correct, collection promise never recorded as receipt, workflow status visible.

### M5 — Media and pilot hardening
Voice notes, optional image/document extraction under budget, usage dashboard, accessibility, backup/restore, load and security tests. Pilot rollout only after owner approves provider/privacy/budget. Gate: media processed once, restricted content excluded, rate limits and budget exhaustion fallback work; real-device RTL testing. Defer any feature that destabilizes core.

## 12. Acceptance tests and pilot measurements

Use unit tests for schema validation, Arabic normalization, permissions, dates, state transitions and budget math; integration tests with isolated test database for RLS, transactions, duplicate requests, approvals, jobs and cost reservations; Playwright or equivalent for critical browser journeys. Mock AI responses for deterministic tests, label live-provider tests separately. Create 100–200 anonymized or synthetic Egyptian Arabic/mixed-language benchmark messages with human-labeled expected intents, fields, required clarifications and actions. Include slang, negation, Arabic numerals, typos, follow-up references, conflicting observations, partial info, multi-intent and injection. Compare economical candidates on actual cost, p50/p95 latency, exact field accuracy, correct action and abstention; do not switch model solely on benchmark marketing.

Mandatory end-to-end cases:
- `مستشفى النيل محتاجة ١٠ أجهزة BiPAP وعرض سعر الخميس` → opportunity + follow-up, confirm ambiguous date/account, no invented price.
- `مش ١٠ أجهزة، هما ٦` → correction to explicitly resolved record, preserve source/history.
- `العميل وعد يحول ٣٠٠ ألف الأحد` → commitment + reminder, no accounting receipt.
- `فكرني أكلم الدكتور بكرة` → task for current user, resolve Cairo date.
- `مين عنده مهام متأخرة؟` → authorized SQL query; not hallucinated list.
- `إيه خبرتنا مع المورد ده؟` → retrieve sources or ask which supplier; no fabrication.
- Founder says finance approval rule → draft approved configuration only; no enforcement before approval.
- Duplicate network retry, concurrent writes, revoked permission, expired confirmation, invalid state transition, malicious embedded instruction, budget exhaustion and provider timeout all handled safely.

Pilot targets (not established results): routine capture under 30 seconds user effort; at least 95% exact critical-field extraction on labeled benchmark, 100% permission/critical write tests pass, 100% saved knowledge traceable, zero duplicate records in retry tests; aim 80% daily adoption among active pilot staff, reduce missed follow-ups 50% and reporting time 70% versus measured baseline. Track actual monthly operating cost, cost per successful action, p95 response time and clarification rate. Test 5 users first, expand to 30 after gates. No need for elaborate analytics dashboard: simple admin counters and export suffice. If quality fails, improve schema/context and test cases before adding models or architecture.

## 13. Explicitly deferred

Native iOS/Android, employee-to-employee chat, public/community/viral sharing, full ERP integration, Aql360 integration, advanced business analytics, knowledge graph, multi-agent orchestration, automated model routing, self-hosted models, fine-tuning, generic workflow builder, live voice, automatic WhatsApp ingestion, full offline sync, cross-company data sharing. Preserve stable IDs and audit events so future integration is possible, but do not build it now.

## 14. Owner decisions and launch checklist

Proposed defaults, not approved facts: new isolated repository if no existing Company Brain repo; mobile web rather than native; one workspace pilot with tenant isolation from day one; invite-only membership; one paid hosted model after benchmark; text-first; predefined workflows; EGP planning rate configurable; no ERP writes. Owner must confirm repository, identity/invitation approach, permitted staff/data, provider privacy terms, initial routing owners, reminder hours, budget and retention before production. Validate actual vendor pricing and taxes; no fixed guarantee of monthly cost. No real patient data in MVP. No app has been built by this document.

**Definition of success:** employees talk; company remembers; Brain organizes; business executes. One founder can understand, test and maintain every component. If a feature requires a separate platform or excessive maintenance, defer it unless real pilot evidence proves necessity.
