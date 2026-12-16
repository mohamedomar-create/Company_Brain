-- M3 work engine: accounts/products directory, opportunities, tasks, pending clarifications.
--
-- Rules (docs/DECISIONS.md ADR-025..):
--   * Same security model as M1/M2: clients SELECT through RLS only; every write is a
--     SECURITY DEFINER function that checks workspace, actor, permission and record version.
--   * Every create is idempotent (idem_key per source message / form submission).
--   * Unknown values stay NULL (never 0). value requires a currency. Totals are SQL, per currency.
--   * Visibility: an employee sees their own records; a manager sees their department;
--     an admin sees the workspace. Directory (accounts/products) is visible to all members.

-- ───────────────────────── helpers ─────────────────────────

-- True when the caller may act on records owned by p_user: themself, an admin,
-- or a manager of the same (non-empty) department.
create or replace function private.can_manage(p_user uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships me
    join public.memberships them on them.workspace_id = me.workspace_id and them.user_id = p_user
    where me.user_id = auth.uid() and me.active
      and (me.user_id = p_user
           or me.role = 'admin'
           or (me.role = 'manager' and me.department is not null and me.department = them.department))
  )
$$;

create or replace function private.cairo_today()
returns date language sql stable set search_path = ''
as $$ select (now() at time zone 'Africa/Cairo')::date $$;

-- Search text for a directory entry: name + aliases, normalized (M2 rules).
create or replace function private.directory_text(p_name text, p_aliases text[])
returns text language sql immutable parallel safe set search_path = ''
as $$
  select private.normalize_search(p_name || ' ' || coalesce(array_to_string(p_aliases, ' '), ''))
$$;

-- Assert the source message (if any) is the caller's own user message.
create or replace function private.check_source_message(p_message_id uuid, p_ws uuid)
returns void language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_message_id is null then return; end if;
  if not exists (
    select 1 from public.messages m join public.conversations c on c.id = m.conversation_id
    where m.id = p_message_id and m.author = 'user' and c.owner_id = auth.uid() and c.workspace_id = p_ws
  ) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
end $$;

-- ───────────────────────── directory ─────────────────────────

create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  name text not null check (length(name) between 1 and 200),
  aliases text[] not null default '{}' check (cardinality(aliases) <= 20),
  location text check (length(location) <= 200),
  owner_id uuid,
  created_by uuid not null,
  search_text text generated always as (private.directory_text(name, aliases)) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, owner_id) references public.memberships(workspace_id, user_id)
);
create unique index accounts_name on public.accounts (workspace_id, (private.normalize_search(name)));
create index accounts_search on public.accounts using gin (search_text extensions.gin_trgm_ops);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  name text not null check (length(name) between 1 and 200),
  aliases text[] not null default '{}' check (cardinality(aliases) <= 20),
  active boolean not null default true,
  created_by uuid not null,
  search_text text generated always as (private.directory_text(name, aliases)) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id)
);
create unique index products_name on public.products (workspace_id, (private.normalize_search(name)));

-- ───────────────────────── opportunities ─────────────────────────

create table public.opportunities (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  account_id uuid not null,
  product_id uuid,
  description text not null check (length(description) between 1 and 1000),
  quantity integer check (quantity > 0),
  value numeric(14, 2) check (value >= 0),
  currency text check (currency in ('EGP', 'USD', 'EUR')),
  owner_id uuid not null,
  stage text not null default 'identified'
    check (stage in ('identified', 'qualified', 'quotation', 'negotiation', 'won', 'lost')),
  next_action text check (length(next_action) <= 300),
  next_action_date date,
  no_next_reason text check (length(no_next_reason) <= 300),
  outcome text check (length(outcome) <= 500),
  source_message_id uuid references public.messages(id),
  idem_key text not null,
  version integer not null default 1,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, idem_key),
  unique (workspace_id, id),
  foreign key (workspace_id, account_id) references public.accounts(workspace_id, id),
  foreign key (workspace_id, product_id) references public.products(workspace_id, id),
  foreign key (workspace_id, owner_id) references public.memberships(workspace_id, user_id),
  check (value is null or currency is not null),
  -- Open stages after "identified" need a next action or a reason for none.
  check (stage not in ('qualified', 'quotation', 'negotiation')
         or next_action is not null or no_next_reason is not null),
  check ((stage in ('won', 'lost')) = (closed_at is not null))
);
create index opportunities_owner on public.opportunities (workspace_id, owner_id, stage);
create index opportunities_account on public.opportunities (workspace_id, account_id);

-- ───────────────────────── tasks ─────────────────────────

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  title text not null check (length(title) between 1 and 300),
  assignee_id uuid not null,
  creator_id uuid not null,
  opportunity_id uuid,
  due_on date,                       -- Cairo calendar date; null = unscheduled
  status text not null default 'open'
    check (status in ('pending_ack', 'open', 'in_progress', 'done', 'cancelled')),
  acknowledged_at timestamptz,
  completion_note text check (length(completion_note) <= 1000),
  source_message_id uuid references public.messages(id),
  idem_key text not null,
  version integer not null default 1,
  done_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, idem_key),
  foreign key (workspace_id, assignee_id) references public.memberships(workspace_id, user_id),
  foreign key (workspace_id, creator_id) references public.memberships(workspace_id, user_id),
  foreign key (workspace_id, opportunity_id) references public.opportunities(workspace_id, id)
);
create index tasks_assignee on public.tasks (workspace_id, assignee_id, status, due_on);

-- ───────────────────────── pending clarifications / confirmations ─────────────────────────

create table public.pending_actions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  user_id uuid not null,
  kind text not null check (kind in ('clarification', 'confirmation')),
  payload jsonb not null check (octet_length(payload::text) <= 20000),
  source_message_id uuid references public.messages(id),
  status text not null default 'open' check (status in ('open', 'done', 'cancelled')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, user_id) references public.memberships(workspace_id, user_id)
);
create index pending_open on public.pending_actions (user_id, status, created_at desc);

-- ───────────────────────── RLS ─────────────────────────

alter table public.accounts enable row level security;
alter table public.products enable row level security;
alter table public.opportunities enable row level security;
alter table public.tasks enable row level security;
alter table public.pending_actions enable row level security;

create policy accounts_read on public.accounts for select to authenticated
  using (workspace_id = private.my_workspace_id());
create policy products_read on public.products for select to authenticated
  using (workspace_id = private.my_workspace_id());
create policy opportunities_read on public.opportunities for select to authenticated
  using (workspace_id = private.my_workspace_id() and private.can_manage(owner_id));
create policy tasks_read on public.tasks for select to authenticated
  using (workspace_id = private.my_workspace_id()
         and (assignee_id = auth.uid() or creator_id = auth.uid() or private.can_manage(assignee_id)));
create policy pending_read on public.pending_actions for select to authenticated
  using (user_id = auth.uid() and workspace_id = private.my_workspace_id());

-- ───────────────────────── RPC: directory ─────────────────────────

-- Any member may add an account/product (needed to resolve a new customer from chat).
-- Same normalized name → the existing entry is returned (duplicate = true).
create or replace function public.create_account(p_name text, p_aliases text[] default '{}', p_location text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  v_name text := left(trim(coalesce(p_name, '')), 200);
  a public.accounts;
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  if length(v_name) = 0 then raise exception 'invalid' using errcode = '22023'; end if;
  select * into a from public.accounts x
  where x.workspace_id = ws and private.normalize_search(x.name) = private.normalize_search(v_name);
  if a.id is not null then
    return jsonb_build_object('id', a.id, 'name', a.name, 'duplicate', true);
  end if;
  insert into public.accounts (workspace_id, name, aliases, location, created_by)
  values (ws, v_name,
          coalesce((select array_agg(distinct left(trim(x), 200)) from unnest(p_aliases) x where trim(x) <> ''), '{}'),
          nullif(trim(p_location), ''), auth.uid())
  returning * into a;
  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data)
  values (ws, auth.uid(), 'account', a.id, 'created', jsonb_build_object('name', a.name));
  return jsonb_build_object('id', a.id, 'name', a.name, 'duplicate', false);
end $$;

-- Admin edits name/aliases/location.
create or replace function public.update_account(p_id uuid, p_name text, p_aliases text[], p_location text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  a public.accounts;
begin
  if ws is null or private.my_role() <> 'admin' then raise exception 'forbidden' using errcode = '42501'; end if;
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'invalid' using errcode = '22023'; end if;
  update public.accounts set
    name = left(trim(p_name), 200),
    aliases = coalesce((select array_agg(distinct left(trim(x), 200)) from unnest(p_aliases) x where trim(x) <> ''), '{}'),
    location = nullif(trim(p_location), ''),
    updated_at = now()
  where id = p_id and workspace_id = ws
  returning * into a;
  if a.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data)
  values (ws, auth.uid(), 'account', a.id, 'updated', jsonb_build_object('name', a.name, 'aliases', a.aliases));
  return jsonb_build_object('id', a.id, 'name', a.name);
end $$;

create or replace function public.create_product(p_name text, p_aliases text[] default '{}')
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  v_name text := left(trim(coalesce(p_name, '')), 200);
  p public.products;
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  if length(v_name) = 0 then raise exception 'invalid' using errcode = '22023'; end if;
  select * into p from public.products x
  where x.workspace_id = ws and private.normalize_search(x.name) = private.normalize_search(v_name);
  if p.id is not null then
    return jsonb_build_object('id', p.id, 'name', p.name, 'duplicate', true);
  end if;
  insert into public.products (workspace_id, name, aliases, created_by)
  values (ws, v_name,
          coalesce((select array_agg(distinct left(trim(x), 200)) from unnest(p_aliases) x where trim(x) <> ''), '{}'),
          auth.uid())
  returning * into p;
  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data)
  values (ws, auth.uid(), 'product', p.id, 'created', jsonb_build_object('name', p.name));
  return jsonb_build_object('id', p.id, 'name', p.name, 'duplicate', false);
end $$;

create or replace function public.update_product(p_id uuid, p_name text, p_aliases text[], p_active boolean default true)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  p public.products;
begin
  if ws is null or private.my_role() <> 'admin' then raise exception 'forbidden' using errcode = '42501'; end if;
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'invalid' using errcode = '22023'; end if;
  update public.products set
    name = left(trim(p_name), 200),
    aliases = coalesce((select array_agg(distinct left(trim(x), 200)) from unnest(p_aliases) x where trim(x) <> ''), '{}'),
    active = coalesce(p_active, true),
    updated_at = now()
  where id = p_id and workspace_id = ws
  returning * into p;
  if p.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data)
  values (ws, auth.uid(), 'product', p.id, 'updated', jsonb_build_object('name', p.name, 'aliases', p.aliases));
  return jsonb_build_object('id', p.id, 'name', p.name);
end $$;

-- Directory entries mentioned in a text: every name/alias (normalized, ≥ 3 chars) that occurs
-- as whole words, longest match first. Runs as the caller (RLS: own workspace).
create or replace function public.match_directory(p_text text)
returns table (kind text, id uuid, name text, matched text, match_length integer)
language sql stable set search_path = ''
as $$
  with t as (select ' ' || private.normalize_search(p_text) || ' ' as nt),
  entries as (
    select 'account'::text as kind, a.id, a.name, unnest(array[a.name] || a.aliases) as label
    from public.accounts a where a.workspace_id = private.my_workspace_id()
    union all
    select 'product', p.id, p.name, unnest(array[p.name] || p.aliases)
    from public.products p where p.workspace_id = private.my_workspace_id() and p.active
  ),
  hits as (
    select e.kind, e.id, e.name, private.normalize_search(e.label) as nl
    from entries e, t
    where length(private.normalize_search(e.label)) >= 3
      and t.nt like '% ' || private.normalize_search(e.label) || ' %'
  )
  select kind, id, name, max(nl), max(length(nl))::int
  from hits group by kind, id, name
  order by 5 desc, 3
  limit 20
$$;

-- Accounts that resemble a hint (for clarification choices): exact/alias first, then similar.
create or replace function public.find_accounts(p_hint text)
returns table (id uuid, name text, exact boolean, score real)
language sql stable set search_path = ''
as $$
  with h as (select private.normalize_search(p_hint) as nh)
  select a.id, a.name,
    exists (select 1 from unnest(array[a.name] || a.aliases) l where private.normalize_search(l) = h.nh) as exact,
    extensions.word_similarity(h.nh, a.search_text) as score
  from public.accounts a, h
  where a.workspace_id = private.my_workspace_id() and length(h.nh) >= 2
    and (a.search_text like '%' || h.nh || '%' or extensions.word_similarity(h.nh, a.search_text) >= 0.5)
  order by 3 desc, 4 desc, a.name
  limit 5
$$;

-- ───────────────────────── RPC: opportunities ─────────────────────────

create or replace function public.create_opportunity(
  p_source_message_id uuid, p_key text, p_account_id uuid, p_product_id uuid, p_description text,
  p_quantity integer default null, p_value numeric default null, p_currency text default null,
  p_followup_title text default null, p_followup_due date default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  v_key text;
  o public.opportunities;
  t public.tasks;
  v_follow text := nullif(left(trim(coalesce(p_followup_title, '')), 300), '');
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  if coalesce(trim(p_key), '') = '' or length(p_key) > 120 then raise exception 'invalid' using errcode = '22023'; end if;
  perform private.check_source_message(p_source_message_id, ws);
  v_key := coalesce('msg:' || p_source_message_id::text, 'form') || ':' || p_key;

  select * into o from public.opportunities x where x.workspace_id = ws and x.idem_key = v_key;
  if o.id is not null then
    select * into t from public.tasks x where x.workspace_id = ws and x.idem_key = v_key || ':followup';
    return jsonb_build_object('id', o.id, 'version', o.version, 'task_id', t.id, 'duplicate', true);
  end if;

  if length(trim(coalesce(p_description, ''))) = 0
     or (p_quantity is not null and p_quantity <= 0)
     or (p_value is not null and (p_value < 0 or p_currency is null))
     or (p_currency is not null and p_currency not in ('EGP', 'USD', 'EUR')) then
    raise exception 'invalid' using errcode = '22023';
  end if;
  if not exists (select 1 from public.accounts a where a.id = p_account_id and a.workspace_id = ws) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if p_product_id is not null
     and not exists (select 1 from public.products p where p.id = p_product_id and p.workspace_id = ws) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  insert into public.opportunities
    (workspace_id, account_id, product_id, description, quantity, value, currency, owner_id,
     next_action, next_action_date, source_message_id, idem_key)
  values (ws, p_account_id, p_product_id, left(trim(p_description), 1000), p_quantity, p_value,
          case when p_value is null then null else p_currency end, auth.uid(),
          v_follow, case when v_follow is null then null else p_followup_due end, p_source_message_id, v_key)
  returning * into o;
  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data, source_message_id)
  values (ws, auth.uid(), 'opportunity', o.id, 'created',
          jsonb_build_object('account_id', o.account_id, 'quantity', o.quantity, 'value', o.value, 'currency', o.currency),
          p_source_message_id);

  if v_follow is not null then
    insert into public.tasks (workspace_id, title, assignee_id, creator_id, opportunity_id, due_on, status,
                              acknowledged_at, source_message_id, idem_key)
    values (ws, v_follow, auth.uid(), auth.uid(), o.id, p_followup_due, 'open', now(),
            p_source_message_id, v_key || ':followup')
    returning * into t;
    insert into public.events (workspace_id, actor_id, entity, entity_id, action, data, source_message_id)
    values (ws, auth.uid(), 'task', t.id, 'created', jsonb_build_object('opportunity_id', o.id, 'due_on', t.due_on),
            p_source_message_id);
  end if;
  return jsonb_build_object('id', o.id, 'version', o.version, 'task_id', t.id, 'duplicate', false);
end $$;

-- Field changes with optimistic locking. p_patch keys: description, quantity, value, currency,
-- product_id, next_action, next_action_date, no_next_reason. A JSON null clears (= unknown).
create or replace function public.update_opportunity(p_id uuid, p_version integer, p_patch jsonb,
  p_source_message_id uuid default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  o public.opportunities;
  n public.opportunities;
  k text;
  v_before jsonb := '{}';
  v_after jsonb := '{}';
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then raise exception 'invalid' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(p_patch) loop
    if k not in ('description', 'quantity', 'value', 'currency', 'product_id', 'next_action',
                 'next_action_date', 'no_next_reason') then
      raise exception 'invalid' using errcode = '22023';
    end if;
  end loop;
  perform private.check_source_message(p_source_message_id, ws);

  select * into o from public.opportunities x where x.id = p_id and x.workspace_id = ws for update;
  if o.id is null or not private.can_manage(o.owner_id) then raise exception 'not_found' using errcode = 'P0002'; end if;
  if o.stage in ('won', 'lost') then raise exception 'not_editable' using errcode = '42501'; end if;
  if o.version <> p_version then raise exception 'stale_version' using errcode = '40001'; end if;

  n := o;
  if p_patch ? 'description' then n.description := nullif(left(trim(p_patch ->> 'description'), 1000), ''); end if;
  if p_patch ? 'quantity' then n.quantity := (p_patch ->> 'quantity')::integer; end if;
  if p_patch ? 'value' then n.value := (p_patch ->> 'value')::numeric; end if;
  if p_patch ? 'currency' then n.currency := p_patch ->> 'currency'; end if;
  if p_patch ? 'product_id' then n.product_id := (p_patch ->> 'product_id')::uuid; end if;
  if p_patch ? 'next_action' then n.next_action := nullif(left(trim(p_patch ->> 'next_action'), 300), ''); end if;
  if p_patch ? 'next_action_date' then n.next_action_date := (p_patch ->> 'next_action_date')::date; end if;
  if p_patch ? 'no_next_reason' then n.no_next_reason := nullif(left(trim(p_patch ->> 'no_next_reason'), 300), ''); end if;
  if n.value is null then n.currency := case when p_patch ? 'currency' then n.currency else null end; end if;

  if n.description is null or (n.quantity is not null and n.quantity <= 0)
     or (n.value is not null and (n.value < 0 or n.currency is null))
     or (n.currency is not null and n.currency not in ('EGP', 'USD', 'EUR'))
     or (n.value is null and n.currency is not null) then
    raise exception 'invalid' using errcode = '22023';
  end if;
  if n.product_id is not null
     and not exists (select 1 from public.products p where p.id = n.product_id and p.workspace_id = ws) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if n.stage in ('qualified', 'quotation', 'negotiation') and n.next_action is null and n.no_next_reason is null then
    raise exception 'next_action_required' using errcode = '22023';
  end if;

  for k in select jsonb_object_keys(p_patch) loop
    v_before := v_before || jsonb_build_object(k, to_jsonb(o) -> k);
    v_after := v_after || jsonb_build_object(k, to_jsonb(n) -> k);
  end loop;
  if v_before = v_after then
    return jsonb_build_object('id', o.id, 'version', o.version, 'changed', false);
  end if;

  update public.opportunities set
    description = n.description, quantity = n.quantity, value = n.value, currency = n.currency,
    product_id = n.product_id, next_action = n.next_action, next_action_date = n.next_action_date,
    no_next_reason = n.no_next_reason, version = o.version + 1, updated_at = now()
  where id = o.id;
  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data, source_message_id)
  values (ws, auth.uid(), 'opportunity', o.id, 'updated',
          jsonb_build_object('before', v_before, 'after', v_after), p_source_message_id);
  return jsonb_build_object('id', o.id, 'version', o.version + 1, 'changed', true);
end $$;

-- Stage changes. Moving back needs a reason; won/lost need an outcome (the app asks for
-- confirmation first). Closed opportunities cannot move.
create or replace function public.set_opportunity_stage(p_id uuid, p_version integer, p_stage text,
  p_reason text default null, p_outcome text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  o public.opportunities;
  stages text[] := array['identified', 'qualified', 'quotation', 'negotiation'];
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_outcome text := nullif(left(trim(coalesce(p_outcome, '')), 500), '');
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  if p_stage not in ('identified', 'qualified', 'quotation', 'negotiation', 'won', 'lost') then
    raise exception 'invalid' using errcode = '22023';
  end if;
  select * into o from public.opportunities x where x.id = p_id and x.workspace_id = ws for update;
  if o.id is null or not private.can_manage(o.owner_id) then raise exception 'not_found' using errcode = 'P0002'; end if;
  if o.version <> p_version then raise exception 'stale_version' using errcode = '40001'; end if;
  if o.stage in ('won', 'lost') then raise exception 'not_editable' using errcode = '42501'; end if;
  if p_stage = o.stage then raise exception 'invalid_transition' using errcode = '22023'; end if;
  if p_stage in ('won', 'lost') and v_outcome is null then raise exception 'outcome_required' using errcode = '22023'; end if;
  if p_stage = any(stages) and array_position(stages, p_stage) < array_position(stages, o.stage) and v_reason is null then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  if p_stage in ('qualified', 'quotation', 'negotiation') and o.next_action is null and o.no_next_reason is null then
    raise exception 'next_action_required' using errcode = '22023';
  end if;

  update public.opportunities set
    stage = p_stage, outcome = coalesce(v_outcome, outcome),
    closed_at = case when p_stage in ('won', 'lost') then now() else null end,
    version = o.version + 1, updated_at = now()
  where id = o.id;
  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data)
  values (ws, auth.uid(), 'opportunity', o.id, 'stage_changed',
          jsonb_build_object('from', o.stage, 'to', p_stage, 'reason', v_reason, 'outcome', v_outcome));
  return jsonb_build_object('id', o.id, 'version', o.version + 1, 'stage', p_stage);
end $$;

-- ───────────────────────── RPC: tasks ─────────────────────────

-- Self-tasks are open at once. Assigning to someone else needs a manager (same department)
-- or an admin, and starts as pending acknowledgment.
create or replace function public.create_task(p_source_message_id uuid, p_key text, p_title text,
  p_assignee_id uuid default null, p_due_on date default null, p_opportunity_id uuid default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  v_role text := private.my_role();
  v_key text;
  v_assignee uuid := coalesce(p_assignee_id, auth.uid());
  v_self boolean;
  t public.tasks;
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  if coalesce(trim(p_key), '') = '' or length(p_key) > 120 then raise exception 'invalid' using errcode = '22023'; end if;
  perform private.check_source_message(p_source_message_id, ws);
  v_key := coalesce('msg:' || p_source_message_id::text, 'form') || ':' || p_key;

  select * into t from public.tasks x where x.workspace_id = ws and x.idem_key = v_key;
  if t.id is not null then
    return jsonb_build_object('id', t.id, 'version', t.version, 'status', t.status, 'duplicate', true);
  end if;

  if length(trim(coalesce(p_title, ''))) = 0 then raise exception 'invalid' using errcode = '22023'; end if;
  v_self := v_assignee = auth.uid();
  if not exists (select 1 from public.memberships m where m.workspace_id = ws and m.user_id = v_assignee and m.active) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if not v_self and not (v_role in ('manager', 'admin') and private.can_manage(v_assignee)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_opportunity_id is not null and not exists (
    select 1 from public.opportunities o where o.id = p_opportunity_id and o.workspace_id = ws and private.can_manage(o.owner_id)
  ) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  insert into public.tasks (workspace_id, title, assignee_id, creator_id, opportunity_id, due_on, status,
                            acknowledged_at, source_message_id, idem_key)
  values (ws, left(trim(p_title), 300), v_assignee, auth.uid(), p_opportunity_id, p_due_on,
          case when v_self then 'open' else 'pending_ack' end, case when v_self then now() end,
          p_source_message_id, v_key)
  returning * into t;
  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data, source_message_id)
  values (ws, auth.uid(), 'task', t.id, 'created',
          jsonb_build_object('assignee_id', t.assignee_id, 'due_on', t.due_on, 'status', t.status), p_source_message_id);
  return jsonb_build_object('id', t.id, 'version', t.version, 'status', t.status, 'duplicate', false);
end $$;

-- acknowledge | start | complete (assignee) · cancel (creator, or a manager/admin over the assignee)
-- · reschedule (assignee or creator; p_due_on, null = unscheduled)
create or replace function public.task_action(p_id uuid, p_version integer, p_action text,
  p_note text default null, p_due_on date default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  v_role text := private.my_role();
  t public.tasks;
  v_status text;
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  if p_action not in ('acknowledge', 'start', 'complete', 'cancel', 'reschedule') then
    raise exception 'invalid' using errcode = '22023';
  end if;
  select * into t from public.tasks x where x.id = p_id and x.workspace_id = ws for update;
  if t.id is null or not (t.assignee_id = auth.uid() or t.creator_id = auth.uid() or private.can_manage(t.assignee_id)) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if t.version <> p_version then raise exception 'stale_version' using errcode = '40001'; end if;
  if t.status in ('done', 'cancelled') then raise exception 'invalid_transition' using errcode = '22023'; end if;

  if p_action in ('acknowledge', 'start', 'complete') and t.assignee_id <> auth.uid() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_action = 'cancel' and not (t.creator_id = auth.uid()
      or (v_role in ('manager', 'admin') and private.can_manage(t.assignee_id) and t.assignee_id <> auth.uid())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_action = 'reschedule' and not (t.assignee_id = auth.uid() or t.creator_id = auth.uid()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_status := case p_action
    when 'acknowledge' then case when t.status = 'pending_ack' then 'open' end
    when 'start' then case when t.status = 'open' then 'in_progress' end
    when 'complete' then case when t.status in ('open', 'in_progress') then 'done' end
    when 'cancel' then 'cancelled'
    when 'reschedule' then t.status
  end;
  if v_status is null then raise exception 'invalid_transition' using errcode = '22023'; end if;

  update public.tasks set
    status = v_status,
    acknowledged_at = case when p_action = 'acknowledge' then now() else acknowledged_at end,
    completion_note = case when p_action = 'complete' then nullif(left(trim(coalesce(p_note, '')), 1000), '') else completion_note end,
    due_on = case when p_action = 'reschedule' then p_due_on else due_on end,
    done_at = case when v_status = 'done' then now() else done_at end,
    version = t.version + 1, updated_at = now()
  where id = t.id;
  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data)
  values (ws, auth.uid(), 'task', t.id, p_action,
          jsonb_build_object('from', t.status, 'to', v_status, 'due_on',
                             case when p_action = 'reschedule' then p_due_on else t.due_on end));
  return jsonb_build_object('id', t.id, 'version', t.version + 1, 'status', v_status);
end $$;

-- ───────────────────────── RPC: pending clarifications ─────────────────────────

-- One open clarification per user: a new one cancels the previous.
create or replace function public.create_pending(p_kind text, p_payload jsonb, p_source_message_id uuid,
  p_ttl_minutes integer default 60)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  p public.pending_actions;
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  if p_kind not in ('clarification', 'confirmation') or p_payload is null
     or p_ttl_minutes not between 1 and 1440 then
    raise exception 'invalid' using errcode = '22023';
  end if;
  perform private.check_source_message(p_source_message_id, ws);
  update public.pending_actions set status = 'cancelled'
  where user_id = auth.uid() and status = 'open';
  insert into public.pending_actions (workspace_id, user_id, kind, payload, source_message_id, expires_at)
  values (ws, auth.uid(), p_kind, p_payload, p_source_message_id, now() + make_interval(mins => p_ttl_minutes))
  returning * into p;
  return jsonb_build_object('id', p.id, 'expires_at', p.expires_at);
end $$;

-- Claim an open, unexpired pending action exactly once; returns its payload.
create or replace function public.claim_pending(p_id uuid, p_status text default 'done')
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  p public.pending_actions;
begin
  if p_status not in ('done', 'cancelled') then raise exception 'invalid' using errcode = '22023'; end if;
  update public.pending_actions set status = p_status
  where id = p_id and user_id = auth.uid() and status = 'open' and expires_at > now()
    and workspace_id = private.my_workspace_id()
  returning * into p;
  if p.id is null then raise exception 'expired' using errcode = '22023'; end if;
  return jsonb_build_object('id', p.id, 'kind', p.kind, 'payload', p.payload, 'source_message_id', p.source_message_id);
end $$;

-- ───────────────────────── read helpers (run as the caller; RLS applies) ─────────────────────────

-- Open pipeline per stage and currency. Opportunities without a value are counted, never summed.
create or replace function public.pipeline_summary()
returns table (stage text, currency text, opportunities integer, with_value integer, total_value numeric)
language sql stable set search_path = ''
as $$
  select o.stage, o.currency, count(*)::int, count(o.value)::int, sum(o.value)
  from public.opportunities o
  where o.workspace_id = private.my_workspace_id() and o.stage not in ('won', 'lost')
  group by o.stage, o.currency
  order by array_position(array['identified', 'qualified', 'quotation', 'negotiation'], o.stage), o.currency nulls last
$$;

-- ───────────────────────── grants ─────────────────────────

-- Supabase grants new public tables to anon/authenticated by default: reset to SELECT only.
revoke all on public.accounts, public.products, public.opportunities, public.tasks, public.pending_actions
  from anon, authenticated;
grant select on public.accounts, public.products, public.opportunities, public.tasks, public.pending_actions
  to authenticated;

revoke all on function
  private.can_manage(uuid), private.cairo_today(), private.directory_text(text, text[]),
  private.check_source_message(uuid, uuid),
  public.create_account(text, text[], text), public.update_account(uuid, text, text[], text),
  public.create_product(text, text[]), public.update_product(uuid, text, text[], boolean),
  public.match_directory(text), public.find_accounts(text),
  public.create_opportunity(uuid, text, uuid, uuid, text, integer, numeric, text, text, date),
  public.update_opportunity(uuid, integer, jsonb, uuid),
  public.set_opportunity_stage(uuid, integer, text, text, text),
  public.create_task(uuid, text, text, uuid, date, uuid),
  public.task_action(uuid, integer, text, text, date),
  public.create_pending(text, jsonb, uuid, integer), public.claim_pending(uuid, text),
  public.pipeline_summary()
  from public, anon;

grant execute on function
  private.can_manage(uuid), private.cairo_today(), private.directory_text(text, text[]),
  public.create_account(text, text[], text), public.update_account(uuid, text, text[], text),
  public.create_product(text, text[]), public.update_product(uuid, text, text[], boolean),
  public.match_directory(text), public.find_accounts(text),
  public.create_opportunity(uuid, text, uuid, uuid, text, integer, numeric, text, text, date),
  public.update_opportunity(uuid, integer, jsonb, uuid),
  public.set_opportunity_stage(uuid, integer, text, text, text),
  public.create_task(uuid, text, text, uuid, date, uuid),
  public.task_action(uuid, integer, text, text, date),
  public.create_pending(text, jsonb, uuid, integer), public.claim_pending(uuid, text),
  public.pipeline_summary()
  to authenticated;
