-- M1 foundation: workspaces, members, invitations, private chat, draft knowledge,
-- audit events and AI cost ledger.
--
-- Security model (see docs/DECISIONS.md ADR-002, ADR-014):
--   * Clients can only SELECT through RLS. No table has insert/update/delete policies.
--   * All writes go through SECURITY DEFINER functions that check the actor explicitly.
--   * Brain replies and the AI ledger need the server secret (hash stored in private.server_secret).
--   * The Supabase service-role key is not used by the app.

create schema if not exists private;
create extension if not exists pgcrypto with schema extensions;

-- ───────────────────────── tables ─────────────────────────

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 120),
  timezone text not null default 'Africa/Cairo',
  currency text not null default 'EGP' check (currency ~ '^[A-Z]{3}$'),
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('employee', 'manager', 'admin')),
  department text,
  display_name text not null check (length(display_name) between 1 and 120),
  locale text not null default 'ar' check (locale in ('ar', 'en')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id),                 -- MVP: one workspace per user
  unique (workspace_id, user_id)    -- target for tenant-consistent FKs
);

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  email text not null check (email = lower(email) and email like '%_@_%'),
  role text not null check (role in ('employee', 'manager', 'admin')),
  department text,
  display_name text not null check (length(display_name) between 1 and 120),
  invited_by uuid references auth.users(id),
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index invitations_one_open_per_email
  on public.invitations (email) where accepted_at is null and revoked_at is null;

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  owner_id uuid not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, owner_id),
  unique (workspace_id, id),
  foreign key (workspace_id, owner_id) references public.memberships(workspace_id, user_id)
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  author text not null check (author in ('user', 'brain', 'system')),
  content text not null check (length(content) between 1 and 4000),
  status text not null default 'done' check (status in ('processing', 'done', 'failed')),
  client_key text not null check (length(client_key) between 8 and 80),
  reply_to uuid references public.messages(id),
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (conversation_id, client_key),
  foreign key (workspace_id, conversation_id) references public.conversations(workspace_id, id)
);
create index messages_chronology on public.messages (conversation_id, created_at);

create table public.knowledge_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  author_id uuid not null,
  title text not null check (length(title) between 1 and 200),
  content text not null check (length(content) between 1 and 4000),
  kind text not null default 'observation'
    check (kind in ('observation', 'experience', 'policy_draft', 'policy', 'document_excerpt')),
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  visibility text not null default 'private' check (visibility in ('private', 'team', 'workspace')),
  verification text not null default 'unverified' check (verification in ('unverified', 'verified')),
  source_message_id uuid references public.messages(id),
  idem_key text not null,
  observed_at timestamptz not null default now(),
  supersedes_id uuid references public.knowledge_items(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, idem_key),
  foreign key (workspace_id, author_id) references public.memberships(workspace_id, user_id)
);
create index knowledge_items_author on public.knowledge_items (workspace_id, author_id, created_at desc);

create table public.events (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id),
  actor_id uuid,                     -- null = system
  entity text not null,
  entity_id uuid,
  action text not null,
  data jsonb not null default '{}'::jsonb,   -- safe fields only, never secrets or prompts
  source_message_id uuid,
  created_at timestamptz not null default now()
);
create index events_entity on public.events (workspace_id, entity, entity_id);

create table public.ai_budget (
  workspace_id uuid not null references public.workspaces(id),
  month date not null,
  cap_egp numeric(12, 2) not null check (cap_egp >= 0),
  reserved_egp numeric(14, 6) not null default 0 check (reserved_egp >= 0),
  spent_egp numeric(14, 6) not null default 0 check (spent_egp >= 0),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, month)
);

create table public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  user_id uuid,
  request_id uuid not null unique,
  month date not null,
  purpose text not null,
  provider text not null,
  model text not null,
  input_tokens integer,
  output_tokens integer,
  reserved_egp numeric(14, 6) not null,
  cost_egp numeric(14, 6),
  fx_rate numeric(10, 4) not null,
  price_version text not null,
  status text not null default 'reserved' check (status in ('reserved', 'settled', 'failed')),
  error_code text,
  created_at timestamptz not null default now(),
  settled_at timestamptz
);
create index ai_usage_month on public.ai_usage (workspace_id, month);

create table private.server_secret (
  id boolean primary key default true check (id),
  secret_sha256 text not null
);

-- ───────────────────────── helpers ─────────────────────────

create or replace function private.my_membership()
returns table (workspace_id uuid, role text, department text)
language sql stable security definer set search_path = ''
as $$
  select m.workspace_id, m.role, m.department
  from public.memberships m
  where m.user_id = auth.uid() and m.active
$$;

create or replace function private.my_workspace_id()
returns uuid language sql stable security definer set search_path = ''
as $$ select workspace_id from private.my_membership() $$;

create or replace function private.my_role()
returns text language sql stable security definer set search_path = ''
as $$ select role from private.my_membership() $$;

create or replace function private.check_server_secret(p_secret text)
returns void language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_secret is null or not exists (
    select 1 from private.server_secret s
    where s.secret_sha256 = encode(extensions.digest(p_secret, 'sha256'), 'hex')
  ) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end $$;

create or replace function private.cairo_month(p_workspace uuid)
returns date language sql stable security definer set search_path = ''
as $$
  select (date_trunc('month', now() at time zone w.timezone))::date
  from public.workspaces w where w.id = p_workspace
$$;

-- ─────────── invitations: only invited emails can become users ───────────

create or replace function private.before_auth_user_insert()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.invitations i
    where i.email = lower(new.email) and i.accepted_at is null and i.revoked_at is null
  ) then
    raise exception 'not_invited' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function private.after_auth_user_insert()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare inv public.invitations;
begin
  select * into inv from public.invitations i
  where i.email = lower(new.email) and i.accepted_at is null and i.revoked_at is null
  for update;

  insert into public.memberships (workspace_id, user_id, role, department, display_name)
  values (inv.workspace_id, new.id, inv.role, inv.department, inv.display_name);

  insert into public.conversations (workspace_id, owner_id) values (inv.workspace_id, new.id);

  update public.invitations set accepted_at = now() where id = inv.id;

  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data)
  values (inv.workspace_id, new.id, 'membership', new.id, 'joined', jsonb_build_object('role', inv.role));
  return new;
end $$;

create trigger company_brain_before_user_insert
  before insert on auth.users for each row execute function private.before_auth_user_insert();
create trigger company_brain_after_user_insert
  after insert on auth.users for each row execute function private.after_auth_user_insert();

-- ───────────────────────── RPC: admin ─────────────────────────

create or replace function public.invite_member(
  p_email text, p_display_name text, p_role text default 'employee', p_department text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  v_email text := lower(trim(p_email));
  v_user uuid;
  v_id uuid;
begin
  if ws is null or private.my_role() <> 'admin' then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select u.id into v_user from auth.users u where lower(u.email) = v_email;
  if v_user is not null then
    -- Existing account: add directly if it has no workspace yet.
    if exists (select 1 from public.memberships m where m.user_id = v_user) then
      raise exception 'already_member' using errcode = '23505';
    end if;
    insert into public.memberships (workspace_id, user_id, role, department, display_name)
    values (ws, v_user, p_role, nullif(trim(p_department), ''), trim(p_display_name));
    insert into public.conversations (workspace_id, owner_id) values (ws, v_user);
    insert into public.events (workspace_id, actor_id, entity, entity_id, action, data)
    values (ws, auth.uid(), 'membership', v_user, 'added', jsonb_build_object('role', p_role));
    return jsonb_build_object('status', 'added', 'user_id', v_user);
  end if;

  insert into public.invitations (workspace_id, email, role, department, display_name, invited_by)
  values (ws, v_email, p_role, nullif(trim(p_department), ''), trim(p_display_name), auth.uid())
  returning id into v_id;
  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data)
  values (ws, auth.uid(), 'invitation', v_id, 'created', jsonb_build_object('role', p_role));
  return jsonb_build_object('status', 'invited', 'invitation_id', v_id);
end $$;

create or replace function public.revoke_invitation(p_invitation_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare ws uuid := private.my_workspace_id();
begin
  if ws is null or private.my_role() <> 'admin' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.invitations set revoked_at = now()
  where id = p_invitation_id and workspace_id = ws and accepted_at is null and revoked_at is null;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  insert into public.events (workspace_id, actor_id, entity, entity_id, action)
  values (ws, auth.uid(), 'invitation', p_invitation_id, 'revoked');
end $$;

create or replace function public.set_member_active(p_user_id uuid, p_active boolean)
returns void language plpgsql security definer set search_path = ''
as $$
declare ws uuid := private.my_workspace_id();
begin
  if ws is null or private.my_role() <> 'admin' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'cannot_change_self' using errcode = '22023';
  end if;
  update public.memberships set active = p_active, updated_at = now()
  where user_id = p_user_id and workspace_id = ws;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data)
  values (ws, auth.uid(), 'membership', p_user_id, 'set_active', jsonb_build_object('active', p_active));
end $$;

create or replace function public.set_my_locale(p_locale text)
returns void language sql security definer set search_path = ''
as $$
  update public.memberships set locale = p_locale, updated_at = now()
  where user_id = auth.uid() and active and p_locale in ('ar', 'en')
$$;

-- ───────────────────────── RPC: chat ─────────────────────────

-- Saves the user's message once per client_key. Returns whether the server should process it.
create or replace function public.post_message(p_client_key text, p_content text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  conv uuid;
  msg public.messages;
  reply public.messages;
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;

  select c.id into conv from public.conversations c where c.workspace_id = ws and c.owner_id = auth.uid();
  if conv is null then
    insert into public.conversations (workspace_id, owner_id) values (ws, auth.uid()) returning id into conv;
  end if;

  insert into public.messages (workspace_id, conversation_id, author, content, status, client_key)
  values (ws, conv, 'user', p_content, 'processing', p_client_key)
  on conflict (conversation_id, client_key) do nothing
  returning * into msg;

  if msg.id is not null then
    return jsonb_build_object('message_id', msg.id, 'duplicate', false, 'process', true);
  end if;

  -- Duplicate retry: lock the original and decide.
  select * into msg from public.messages m
  where m.conversation_id = conv and m.client_key = p_client_key for update;

  if msg.status = 'failed'
     or (msg.status = 'processing' and msg.updated_at < now() - interval '2 minutes') then
    update public.messages set status = 'processing', updated_at = now() where id = msg.id;
    return jsonb_build_object('message_id', msg.id, 'duplicate', true, 'process', true);
  end if;

  select * into reply from public.messages r where r.reply_to = msg.id and r.author = 'brain';
  return jsonb_build_object(
    'message_id', msg.id, 'duplicate', true, 'process', false, 'status', msg.status,
    'reply', case when reply.id is null then null else to_jsonb(reply) end);
end $$;

-- Server-only: store the Brain's reply (idempotent per user message) and finish the message.
create or replace function public.brain_reply(
  p_server_secret text, p_actor_id uuid, p_message_id uuid,
  p_status text, p_content text, p_meta jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  msg public.messages;
  reply public.messages;
begin
  perform private.check_server_secret(p_server_secret);
  if p_status not in ('done', 'failed') then raise exception 'bad_status' using errcode = '22023'; end if;

  select m.* into msg from public.messages m
  join public.conversations c on c.id = m.conversation_id and c.workspace_id = m.workspace_id
  join public.memberships mb on mb.user_id = c.owner_id and mb.workspace_id = c.workspace_id and mb.active
  where m.id = p_message_id and m.author = 'user' and c.owner_id = p_actor_id
  for update of m;
  if msg.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;

  insert into public.messages (workspace_id, conversation_id, author, content, status, client_key, reply_to, meta)
  values (msg.workspace_id, msg.conversation_id, 'brain', p_content, 'done',
          'reply:' || msg.id::text, msg.id, coalesce(p_meta, '{}'::jsonb))
  on conflict (conversation_id, client_key)
  do update set content = excluded.content, meta = excluded.meta, updated_at = now()
  returning * into reply;

  update public.messages set status = p_status, updated_at = now() where id = msg.id;
  return to_jsonb(reply);
end $$;

-- ───────────────────────── RPC: knowledge (M1: drafts) ─────────────────────────

create or replace function public.save_knowledge_draft(
  p_source_message_id uuid, p_title text, p_content text, p_kind text default 'observation')
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  v_key text := 'msg:' || p_source_message_id::text || ':note';
  item public.knowledge_items;
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  if p_kind in ('policy') then raise exception 'forbidden' using errcode = '42501'; end if;

  if not exists (
    select 1 from public.messages m join public.conversations c on c.id = m.conversation_id
    where m.id = p_source_message_id and m.author = 'user'
      and c.owner_id = auth.uid() and c.workspace_id = ws
  ) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  insert into public.knowledge_items
    (workspace_id, author_id, title, content, kind, source_message_id, idem_key)
  values (ws, auth.uid(), left(trim(p_title), 200), trim(p_content), p_kind, p_source_message_id, v_key)
  on conflict (workspace_id, idem_key) do nothing
  returning * into item;

  if item.id is null then
    select * into item from public.knowledge_items k where k.workspace_id = ws and k.idem_key = v_key;
    return jsonb_build_object('id', item.id, 'title', item.title, 'duplicate', true);
  end if;

  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data, source_message_id)
  values (ws, auth.uid(), 'knowledge_item', item.id, 'draft_created',
          jsonb_build_object('kind', item.kind), p_source_message_id);
  return jsonb_build_object('id', item.id, 'title', item.title, 'duplicate', false);
end $$;

-- ───────────────────────── RPC: AI budget ledger (server only) ─────────────────────────

create or replace function public.ai_reserve(
  p_server_secret text, p_workspace_id uuid, p_user_id uuid, p_request_id uuid,
  p_purpose text, p_provider text, p_model text,
  p_max_cost_egp numeric, p_fx_rate numeric, p_price_version text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_month date;
  v_cap numeric;
  b public.ai_budget;
  v_used numeric;
  s jsonb;
begin
  perform private.check_server_secret(p_server_secret);
  if p_max_cost_egp is null or p_max_cost_egp < 0 then
    raise exception 'bad_cost' using errcode = '22023';
  end if;
  select w.settings into s from public.workspaces w where w.id = p_workspace_id;
  if s is null then raise exception 'not_found' using errcode = 'P0002'; end if;

  v_month := private.cairo_month(p_workspace_id);
  v_cap := coalesce((s ->> 'ai_monthly_cap_egp')::numeric, 3000);

  insert into public.ai_budget (workspace_id, month, cap_egp) values (p_workspace_id, v_month, v_cap)
  on conflict do nothing;
  -- Row lock serializes concurrent reservations for this workspace and month.
  select * into b from public.ai_budget where workspace_id = p_workspace_id and month = v_month for update;

  -- The cap follows the current setting (admins can raise or lower it mid-month).
  if b.cap_egp <> v_cap then
    update public.ai_budget set cap_egp = v_cap where workspace_id = b.workspace_id and month = b.month;
    b.cap_egp := v_cap;
  end if;

  v_used := b.spent_egp + b.reserved_egp;
  if v_used + p_max_cost_egp > b.cap_egp then
    return jsonb_build_object('ok', false, 'reason', 'budget_exhausted',
      'spent_egp', b.spent_egp, 'cap_egp', b.cap_egp);
  end if;

  insert into public.ai_usage (workspace_id, user_id, request_id, month, purpose, provider, model,
                               reserved_egp, fx_rate, price_version)
  values (p_workspace_id, p_user_id, p_request_id, v_month, p_purpose, p_provider, p_model,
          p_max_cost_egp, p_fx_rate, p_price_version);
  update public.ai_budget set reserved_egp = reserved_egp + p_max_cost_egp, updated_at = now()
  where workspace_id = b.workspace_id and month = b.month;

  return jsonb_build_object('ok', true,
    'level', case
      when v_used + p_max_cost_egp >= b.cap_egp * coalesce((s ->> 'ai_restrict_ratio')::numeric, 0.93) then 'restricted'
      when v_used + p_max_cost_egp >= b.cap_egp * coalesce((s ->> 'ai_alert_ratio')::numeric, 0.67) then 'alert'
      else 'ok' end);
end $$;

create or replace function public.ai_settle(
  p_server_secret text, p_request_id uuid, p_status text,
  p_input_tokens integer, p_output_tokens integer, p_cost_egp numeric, p_error_code text default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare u public.ai_usage;
begin
  perform private.check_server_secret(p_server_secret);
  if p_status not in ('settled', 'failed') or p_cost_egp is null or p_cost_egp < 0 then
    raise exception 'bad_args' using errcode = '22023';
  end if;
  select * into u from public.ai_usage where request_id = p_request_id for update;
  if u.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if u.status <> 'reserved' then return; end if;   -- idempotent

  update public.ai_usage
  set status = p_status, input_tokens = p_input_tokens, output_tokens = p_output_tokens,
      cost_egp = p_cost_egp, error_code = p_error_code, settled_at = now()
  where id = u.id;
  update public.ai_budget
  set reserved_egp = greatest(reserved_egp - u.reserved_egp, 0),
      spent_egp = spent_egp + p_cost_egp, updated_at = now()
  where workspace_id = u.workspace_id and month = u.month;
end $$;

-- ───────────────────────── RLS (read-only for clients) ─────────────────────────

alter table public.workspaces enable row level security;
alter table public.memberships enable row level security;
alter table public.invitations enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.knowledge_items enable row level security;
alter table public.events enable row level security;
alter table public.ai_budget enable row level security;
alter table public.ai_usage enable row level security;
alter table private.server_secret enable row level security;

create policy workspaces_read on public.workspaces for select to authenticated
  using (id = private.my_workspace_id());

create policy memberships_read on public.memberships for select to authenticated
  using (workspace_id = private.my_workspace_id());

create policy invitations_read on public.invitations for select to authenticated
  using (workspace_id = private.my_workspace_id() and private.my_role() = 'admin');

create policy conversations_read on public.conversations for select to authenticated
  using (workspace_id = private.my_workspace_id() and owner_id = auth.uid());

create policy messages_read on public.messages for select to authenticated
  using (workspace_id = private.my_workspace_id() and exists (
    select 1 from public.conversations c
    where c.id = conversation_id and c.owner_id = auth.uid()));

create policy knowledge_read on public.knowledge_items for select to authenticated
  using (workspace_id = private.my_workspace_id() and (
    author_id = auth.uid() or (status = 'published' and visibility = 'workspace')));

create policy events_read on public.events for select to authenticated
  using (workspace_id = private.my_workspace_id() and private.my_role() = 'admin');

create policy ai_budget_read on public.ai_budget for select to authenticated
  using (workspace_id = private.my_workspace_id() and private.my_role() = 'admin');

create policy ai_usage_read on public.ai_usage for select to authenticated
  using (workspace_id = private.my_workspace_id() and private.my_role() = 'admin');

-- ───────────────────────── grants ─────────────────────────

revoke all on all tables in schema public from anon, authenticated;
revoke all on all tables in schema private from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated;
revoke all on schema private from public, anon;

grant select on public.workspaces, public.memberships, public.invitations, public.conversations,
  public.messages, public.knowledge_items, public.events, public.ai_budget, public.ai_usage
  to authenticated;

-- RLS policies call these as the querying role.
grant usage on schema private to authenticated;
grant execute on function private.my_membership(), private.my_workspace_id(), private.my_role()
  to authenticated;

grant execute on function
  public.invite_member(text, text, text, text),
  public.revoke_invitation(uuid),
  public.set_member_active(uuid, boolean),
  public.set_my_locale(text),
  public.post_message(text, text),
  public.save_knowledge_draft(uuid, text, text, text),
  public.brain_reply(text, uuid, uuid, text, text, jsonb),
  public.ai_reserve(text, uuid, uuid, uuid, text, text, text, numeric, numeric, text),
  public.ai_settle(text, uuid, text, integer, integer, numeric, text)
  to authenticated;
-- brain_reply / ai_* are callable with a user session but refuse without the server secret.

-- Events are append-only for everyone, including the table owner's API roles.
create or replace function private.events_append_only()
returns trigger language plpgsql as $$
begin raise exception 'events are append-only' using errcode = '42501'; end $$;
create trigger events_no_update_delete before update or delete on public.events
  for each row execute function private.events_append_only();
