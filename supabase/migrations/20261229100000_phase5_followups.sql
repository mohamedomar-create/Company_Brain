-- Phase 5 (spec milestone M4): follow-ups and simple requests.
--
--   * Notices in the chat: a new assignment, an accepted assignment, a routed request and a
--     finished/rejected request each post one system message to the person concerned.
--     Every notice has a unique key per conversation (messages.client_key), so a retry never posts twice.
--   * Morning summary: one per person per work day, at the workspace's summary hour (Cairo time),
--     only when there is something to say. Built from SQL alone: no AI, no cost.
--   * One job runner: pg_cron calls private.run_followups() every 15 minutes. Each workspace/day is
--     claimed in private.job_runs with a lease; a failed run is retried at most 3 times.
--   * Requests: order, service, collection promise, idea. A small fixed template with states
--     draft → submitted → assigned → in_progress → completed/rejected. A collection is a promise
--     to pay, never a receipt. Routing comes from request_routes, set by an admin; with no route the
--     request stays submitted with no owner (an exception admins see), never a made-up assignment.
--   * Rules (workspaces.followup): summary hour, work days, stale-deal days, and escalation of
--     overdue tasks to managers: off until an admin turns it on.

-- ───────────────────────── settings ─────────────────────────

alter table public.workspaces
  add column followup jsonb not null
    default '{"digest_hour": 8, "work_days": [0, 1, 2, 3, 4], "escalate_after_days": null, "stale_days": 14}'::jsonb;

-- ───────────────────────── requests ─────────────────────────

create table public.requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  kind text not null check (kind in ('order', 'service', 'collection', 'idea')),
  title text not null check (length(title) between 1 and 500),
  account_id uuid,
  details jsonb not null default '{}'::jsonb check (octet_length(details::text) <= 4000),
  amount numeric(14, 2) check (amount > 0),
  currency text check (currency in ('EGP', 'USD', 'EUR')),
  promised_on date,
  creator_id uuid not null,
  owner_id uuid,
  status text not null default 'submitted'
    check (status in ('draft', 'submitted', 'assigned', 'in_progress', 'completed', 'rejected')),
  close_note text check (length(close_note) <= 500),
  source_message_id uuid references public.messages(id),
  idem_key text not null,
  version integer not null default 1,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, idem_key),
  foreign key (workspace_id, account_id) references public.accounts(workspace_id, id),
  foreign key (workspace_id, creator_id) references public.memberships(workspace_id, user_id),
  foreign key (workspace_id, owner_id) references public.memberships(workspace_id, user_id),
  check (amount is null or currency is not null),
  check (kind = 'idea' or account_id is not null),
  check (kind <> 'collection' or (amount is not null and promised_on is not null)),
  check ((status in ('assigned', 'in_progress')) <= (owner_id is not null)),
  check ((status in ('completed', 'rejected')) = (closed_at is not null))
);
create index requests_owner on public.requests (workspace_id, owner_id, status);
create index requests_creator on public.requests (workspace_id, creator_id, status);

create table public.request_routes (
  workspace_id uuid not null references public.workspaces(id),
  kind text not null check (kind in ('order', 'service', 'collection', 'idea')),
  owner_id uuid not null,
  updated_by uuid not null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, kind),
  foreign key (workspace_id, owner_id) references public.memberships(workspace_id, user_id)
);

alter table public.requests enable row level security;
alter table public.request_routes enable row level security;
create policy requests_read on public.requests for select to authenticated
  using (workspace_id = private.my_workspace_id()
         and (creator_id = auth.uid() or owner_id = auth.uid() or private.can_manage(creator_id)));
create policy routes_read on public.request_routes for select to authenticated
  using (workspace_id = private.my_workspace_id());

revoke all on public.requests, public.request_routes from anon, authenticated;
grant select on public.requests, public.request_routes to authenticated;

-- ───────────────────────── job records ─────────────────────────

create table private.job_runs (
  job text not null,
  run_key text not null,
  status text not null check (status in ('running', 'done', 'failed')),
  attempts integer not null default 1,
  leased_until timestamptz not null,
  posted integer not null default 0,
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  primary key (job, run_key)
);

-- ───────────────────────── notices in the chat ─────────────────────────

-- Post one system message to a member's chat. p_key makes it unique: a second call with the
-- same key posts nothing and returns false.
create or replace function private.notify(p_ws uuid, p_user uuid, p_key text, p_content text, p_meta jsonb)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  v_conv uuid;
  v_id uuid;
begin
  if not exists (select 1 from public.memberships m where m.workspace_id = p_ws and m.user_id = p_user and m.active) then
    return false;
  end if;
  insert into public.conversations (workspace_id, owner_id) values (p_ws, p_user)
    on conflict (workspace_id, owner_id) do nothing;
  select c.id into v_conv from public.conversations c where c.workspace_id = p_ws and c.owner_id = p_user;
  insert into public.messages (workspace_id, conversation_id, author, content, client_key, meta)
  values (p_ws, v_conv, 'system', left(p_content, 4000), left('n:' || p_key, 80), p_meta)
  on conflict (conversation_id, client_key) do nothing
  returning id into v_id;
  return v_id is not null;
end $$;

create or replace function private.member_name(p_ws uuid, p_user uuid)
returns text language sql stable security definer set search_path = ''
as $$ select m.display_name from public.memberships m where m.workspace_id = p_ws and m.user_id = p_user $$;

create or replace function private.member_locale(p_ws uuid, p_user uuid)
returns text language sql stable security definer set search_path = ''
as $$ select coalesce((select m.locale from public.memberships m where m.workspace_id = p_ws and m.user_id = p_user), 'ar') $$;

create or replace function private.task_card(t public.tasks)
returns jsonb language sql immutable set search_path = ''
as $$ select jsonb_build_object('type', 'task', 'id', t.id, 'title', t.title, 'due_on', t.due_on, 'status', t.status) $$;

create or replace function private.request_card(r public.requests)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('type', 'request', 'id', r.id, 'kind', r.kind, 'title', r.title, 'status', r.status,
    'amount', r.amount, 'currency', r.currency, 'promised_on', r.promised_on,
    'account', (select a.name from public.accounts a where a.id = r.account_id))
$$;

-- Tasks: tell the assignee about a task someone else gave them; tell the giver when it is accepted.
create or replace function private.task_notices()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_by text;
begin
  if tg_op = 'INSERT' and new.status = 'pending_ack' and new.assignee_id <> new.creator_id then
    v_by := private.member_name(new.workspace_id, new.creator_id);
    perform private.notify(new.workspace_id, new.assignee_id, 'assigned:' || new.id,
      case private.member_locale(new.workspace_id, new.assignee_id)
        when 'en' then 'New task from ' || v_by || ': ' || new.title
        else 'مهمة جديدة من ' || v_by || ': ' || new.title end,
      jsonb_build_object('notice', jsonb_build_object('kind', 'assigned', 'by', v_by),
                         'cards', jsonb_build_array(private.task_card(new))));
  elsif tg_op = 'UPDATE' and old.status = 'pending_ack' and new.status = 'open' and new.assignee_id <> new.creator_id then
    v_by := private.member_name(new.workspace_id, new.assignee_id);
    perform private.notify(new.workspace_id, new.creator_id, 'accepted:' || new.id,
      case private.member_locale(new.workspace_id, new.creator_id)
        when 'en' then v_by || ' accepted: ' || new.title
        else v_by || ' قبل المهمة: ' || new.title end,
      jsonb_build_object('notice', jsonb_build_object('kind', 'accepted', 'by', v_by),
                         'cards', jsonb_build_array(private.task_card(new))));
  end if;
  return null;
end $$;
create trigger tasks_notices after insert or update of status on public.tasks
  for each row execute function private.task_notices();

-- Requests: tell the owner when one is routed to them; tell the creator when it is finished or rejected.
create or replace function private.request_notices()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_by text;
begin
  if new.owner_id is not null and new.owner_id <> new.creator_id
     and (tg_op = 'INSERT' or old.owner_id is distinct from new.owner_id) then
    v_by := private.member_name(new.workspace_id, new.creator_id);
    perform private.notify(new.workspace_id, new.owner_id, 'req:' || new.id || ':' || new.owner_id,
      case private.member_locale(new.workspace_id, new.owner_id)
        when 'en' then 'New request from ' || v_by || ': ' || new.title
        else 'طلب جديد من ' || v_by || ': ' || new.title end,
      jsonb_build_object('notice', jsonb_build_object('kind', 'request_assigned', 'by', v_by),
                         'cards', jsonb_build_array(private.request_card(new))));
  end if;
  if tg_op = 'UPDATE' and new.status in ('completed', 'rejected') and old.status is distinct from new.status
     and new.owner_id is distinct from new.creator_id then
    v_by := coalesce(private.member_name(new.workspace_id, new.owner_id), '');
    perform private.notify(new.workspace_id, new.creator_id, 'req:' || new.id || ':' || new.status,
      case private.member_locale(new.workspace_id, new.creator_id)
        when 'en' then 'Request ' || case new.status when 'completed' then 'completed' else 'rejected' end || ': ' || new.title
        else case new.status when 'completed' then 'الطلب خلص: ' else 'الطلب اترفض: ' end || new.title end,
      jsonb_build_object('notice', jsonb_build_object('kind', 'request_' || new.status, 'by', v_by, 'note', new.close_note),
                         'cards', jsonb_build_array(private.request_card(new))));
  end if;
  return null;
end $$;
create trigger requests_notices after insert or update of owner_id, status on public.requests
  for each row execute function private.request_notices();

-- ───────────────────────── requests: RPC ─────────────────────────

create or replace function public.create_request(p_source_message_id uuid, p_key text, p_kind text, p_title text,
  p_account_id uuid default null, p_details jsonb default '{}'::jsonb, p_amount numeric default null,
  p_currency text default null, p_promised_on date default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  v_key text;
  v_owner uuid;
  r public.requests;
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  if coalesce(trim(p_key), '') = '' or length(p_key) > 120 then raise exception 'invalid' using errcode = '22023'; end if;
  perform private.check_source_message(p_source_message_id, ws);
  v_key := coalesce('msg:' || p_source_message_id::text, 'form') || ':' || p_key;

  select * into r from public.requests x where x.workspace_id = ws and x.idem_key = v_key;
  if r.id is not null then
    return jsonb_build_object('id', r.id, 'version', r.version, 'status', r.status, 'owner_id', r.owner_id,
      'owner_name', private.member_name(ws, r.owner_id), 'duplicate', true);
  end if;

  if p_kind not in ('order', 'service', 'collection', 'idea') or length(trim(coalesce(p_title, ''))) = 0 then
    raise exception 'invalid' using errcode = '22023';
  end if;
  if p_kind <> 'idea' and p_account_id is null then raise exception 'account_required' using errcode = '22023'; end if;
  if p_account_id is not null and not exists (
    select 1 from public.accounts a where a.id = p_account_id and a.workspace_id = ws
  ) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if p_kind = 'collection' and (p_amount is null or p_amount <= 0 or p_currency is null or p_promised_on is null) then
    raise exception 'invalid' using errcode = '22023';
  end if;

  select rr.owner_id into v_owner from public.request_routes rr
  join public.memberships m on m.workspace_id = rr.workspace_id and m.user_id = rr.owner_id and m.active
  where rr.workspace_id = ws and rr.kind = p_kind;

  insert into public.requests (workspace_id, kind, title, account_id, details, amount, currency, promised_on,
                               creator_id, owner_id, status, source_message_id, idem_key)
  values (ws, p_kind, left(trim(p_title), 500), p_account_id, coalesce(p_details, '{}'::jsonb),
          case when p_amount > 0 then p_amount end, case when p_amount > 0 then p_currency end, p_promised_on,
          auth.uid(), v_owner, case when v_owner is null then 'submitted' else 'assigned' end,
          p_source_message_id, v_key)
  returning * into r;
  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data, source_message_id)
  values (ws, auth.uid(), 'request', r.id, 'created',
          jsonb_build_object('kind', r.kind, 'status', r.status, 'owner_id', r.owner_id,
                             'amount', r.amount, 'currency', r.currency, 'promised_on', r.promised_on),
          p_source_message_id);
  return jsonb_build_object('id', r.id, 'version', r.version, 'status', r.status, 'owner_id', r.owner_id,
    'owner_name', private.member_name(ws, r.owner_id), 'duplicate', false);
end $$;

-- assign (admin; p_owner) · start / complete (owner) · reject (owner or admin; p_note required)
create or replace function public.request_action(p_id uuid, p_version integer, p_action text,
  p_note text default null, p_owner uuid default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  v_admin boolean := private.my_role() = 'admin';
  r public.requests;
  v_status text;
  v_owner uuid;
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  if p_action not in ('assign', 'start', 'complete', 'reject') then raise exception 'invalid' using errcode = '22023'; end if;
  select * into r from public.requests x where x.id = p_id and x.workspace_id = ws for update;
  if r.id is null or not (r.creator_id = auth.uid() or r.owner_id = auth.uid() or private.can_manage(r.creator_id)) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if r.version <> p_version then raise exception 'stale_version' using errcode = '40001'; end if;
  if r.status in ('completed', 'rejected') then raise exception 'invalid_transition' using errcode = '22023'; end if;

  v_owner := r.owner_id;
  if p_action = 'assign' then
    if not v_admin then raise exception 'forbidden' using errcode = '42501'; end if;
    if p_owner is null or not exists (select 1 from public.memberships m where m.workspace_id = ws and m.user_id = p_owner and m.active) then
      raise exception 'not_found' using errcode = 'P0002';
    end if;
    if r.status not in ('draft', 'submitted', 'assigned') then raise exception 'invalid_transition' using errcode = '22023'; end if;
    v_owner := p_owner;
    v_status := 'assigned';
  elsif p_action = 'reject' then
    if not (r.owner_id = auth.uid() or v_admin) then raise exception 'forbidden' using errcode = '42501'; end if;
    if length(trim(coalesce(p_note, ''))) = 0 then raise exception 'note_required' using errcode = '22023'; end if;
    v_status := 'rejected';
  else
    if r.owner_id is distinct from auth.uid() then raise exception 'forbidden' using errcode = '42501'; end if;
    v_status := case p_action
      when 'start' then case when r.status = 'assigned' then 'in_progress' end
      when 'complete' then case when r.status in ('assigned', 'in_progress') then 'completed' end
    end;
    if v_status is null then raise exception 'invalid_transition' using errcode = '22023'; end if;
  end if;

  update public.requests set
    status = v_status, owner_id = v_owner,
    close_note = case when v_status in ('completed', 'rejected') then nullif(left(trim(coalesce(p_note, '')), 500), '') else close_note end,
    closed_at = case when v_status in ('completed', 'rejected') then now() end,
    version = r.version + 1, updated_at = now()
  where id = r.id;
  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data)
  values (ws, auth.uid(), 'request', r.id, p_action,
          jsonb_build_object('from', r.status, 'to', v_status, 'owner_id', v_owner));
  return jsonb_build_object('id', r.id, 'version', r.version + 1, 'status', v_status);
end $$;

-- Admin: who handles each kind of request. p_owner null removes the route.
create or replace function public.set_request_route(p_kind text, p_owner uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  if private.my_role() <> 'admin' then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_kind not in ('order', 'service', 'collection', 'idea') then raise exception 'invalid' using errcode = '22023'; end if;
  if p_owner is null then
    delete from public.request_routes where workspace_id = ws and kind = p_kind;
  else
    if not exists (select 1 from public.memberships m where m.workspace_id = ws and m.user_id = p_owner and m.active) then
      raise exception 'not_found' using errcode = 'P0002';
    end if;
    insert into public.request_routes (workspace_id, kind, owner_id, updated_by)
    values (ws, p_kind, p_owner, auth.uid())
    on conflict (workspace_id, kind) do update set owner_id = excluded.owner_id, updated_by = excluded.updated_by, updated_at = now();
  end if;
  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data)
  values (ws, auth.uid(), 'workspace', ws, 'route_set', jsonb_build_object('kind', p_kind, 'owner_id', p_owner));
  return jsonb_build_object('kind', p_kind, 'owner_id', p_owner);
end $$;

-- Admin: the follow-up rules. Escalation null = off.
create or replace function public.set_followup_settings(p_digest_hour integer, p_work_days integer[],
  p_escalate_after_days integer, p_stale_days integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  v jsonb;
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  if private.my_role() <> 'admin' then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_digest_hour is null or p_digest_hour not between 5 and 12
     or p_work_days is null or cardinality(p_work_days) = 0
     or exists (select 1 from unnest(p_work_days) d where d is null or d not between 0 and 6)
     or (p_escalate_after_days is not null and p_escalate_after_days not between 1 and 14)
     or p_stale_days is null or p_stale_days not between 3 and 90 then
    raise exception 'invalid' using errcode = '22023';
  end if;
  v := jsonb_build_object('digest_hour', p_digest_hour,
    'work_days', (select jsonb_agg(d order by d) from (select distinct d from unnest(p_work_days) d) x),
    'escalate_after_days', p_escalate_after_days, 'stale_days', p_stale_days);
  update public.workspaces set followup = v where id = ws;
  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data)
  values (ws, auth.uid(), 'workspace', ws, 'followup_set', v);
  return v;
end $$;

-- Members read the rules of their own workspace.
create or replace function public.followup_settings()
returns jsonb language sql stable security definer set search_path = ''
as $$ select w.followup from public.workspaces w where w.id = private.my_workspace_id() $$;

-- ───────────────────────── morning summary ─────────────────────────

-- The summary for one member on one day, or null when there is nothing to say.
create or replace function private.digest_for(p_ws uuid, p_user uuid, p_day date, p_now timestamptz)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  me public.memberships;
  cfg jsonb;
  v_open text[] := array['pending_ack', 'open', 'in_progress'];
  v_due integer; v_overdue integer; v_ack integer; v_coll_due integer; v_coll_late integer;
  v_stale integer; v_unrouted integer := 0; v_team jsonb := '[]'::jsonb; v_esc integer;
  v_cards jsonb;
begin
  select * into me from public.memberships m where m.workspace_id = p_ws and m.user_id = p_user and m.active;
  if me.user_id is null then return null; end if;
  select w.followup into cfg from public.workspaces w where w.id = p_ws;

  select count(*) filter (where t.due_on = p_day),
         count(*) filter (where t.due_on < p_day),
         count(*) filter (where t.status = 'pending_ack')
    into v_due, v_overdue, v_ack
  from public.tasks t where t.workspace_id = p_ws and t.assignee_id = p_user and t.status = any(v_open);

  select count(*) filter (where r.promised_on = p_day), count(*) filter (where r.promised_on < p_day)
    into v_coll_due, v_coll_late
  from public.requests r
  where r.workspace_id = p_ws and r.kind = 'collection' and r.status not in ('completed', 'rejected')
    and (r.creator_id = p_user or r.owner_id = p_user) and r.promised_on <= p_day;

  select count(*) into v_stale from public.opportunities o
  where o.workspace_id = p_ws and o.owner_id = p_user and o.stage not in ('won', 'lost')
    and o.updated_at < p_now - make_interval(days => coalesce((cfg->>'stale_days')::int, 14));

  if me.role = 'admin' then
    select count(*) into v_unrouted from public.requests r
    where r.workspace_id = p_ws and r.owner_id is null and r.status in ('draft', 'submitted');
  end if;

  v_esc := (cfg->>'escalate_after_days')::int;
  if v_esc is not null and me.role in ('manager', 'admin') then
    select coalesce(jsonb_agg(jsonb_build_object('name', x.name, 'count', x.n) order by x.n desc, x.name), '[]'::jsonb)
      into v_team
    from (
      select them.display_name as name, count(*)::int as n
      from public.tasks t
      join public.memberships them on them.workspace_id = t.workspace_id and them.user_id = t.assignee_id
      where t.workspace_id = p_ws and t.assignee_id <> p_user and t.status = any(v_open)
        and t.due_on <= p_day - v_esc
        and (me.role = 'admin' or (me.department is not null and them.department = me.department))
      group by them.display_name
      limit 10
    ) x;
  end if;

  if v_due + v_overdue + v_ack + v_coll_due + v_coll_late + v_stale + v_unrouted = 0 and v_team = '[]'::jsonb then
    return null;
  end if;

  select coalesce(jsonb_agg(c), '[]'::jsonb) into v_cards from (
    select private.task_card(t) as c from public.tasks t
    where t.workspace_id = p_ws and t.assignee_id = p_user and t.status = any(v_open) and t.due_on <= p_day
    order by t.due_on, t.created_at limit 5
  ) a;
  v_cards := v_cards || coalesce((select jsonb_agg(c) from (
    select private.request_card(r) as c from public.requests r
    where r.workspace_id = p_ws and r.kind = 'collection' and r.status not in ('completed', 'rejected')
      and (r.creator_id = p_user or r.owner_id = p_user) and r.promised_on <= p_day
    order by r.promised_on, r.created_at limit 3
  ) b), '[]'::jsonb);

  return jsonb_build_object(
    'notice', jsonb_build_object('kind', 'digest', 'day', p_day, 'due_today', v_due, 'overdue', v_overdue,
      'pending_ack', v_ack, 'collections_due', v_coll_due, 'collections_late', v_coll_late,
      'stale', v_stale, 'unrouted', v_unrouted, 'team_overdue', v_team, 'escalate_after_days', v_esc),
    'cards', v_cards);
end $$;

create or replace function private.post_digest(p_ws uuid, p_user uuid, p_day date, p_now timestamptz)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  v jsonb := private.digest_for(p_ws, p_user, p_day, p_now);
begin
  if v is null then return false; end if;
  return private.notify(p_ws, p_user, 'digest:' || p_day,
    case private.member_locale(p_ws, p_user) when 'en' then 'Your morning summary' else 'ملخص الصبح' end, v);
end $$;

-- The scheduled job. Safe to call any number of times: each workspace/day is claimed once,
-- and each summary has a unique key. Returns how many summaries were posted.
create or replace function private.run_followups(p_now timestamptz default now())
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  w record;
  m record;
  v_local timestamp;
  v_day date;
  v_key text;
  v_posted integer;
  v_total integer := 0;
begin
  for w in select x.id, x.timezone, x.followup from public.workspaces x loop
    v_local := p_now at time zone w.timezone;
    v_day := v_local::date;
    continue when extract(hour from v_local) < coalesce((w.followup->>'digest_hour')::int, 8);
    continue when not (extract(dow from v_local)::int in
      (select jsonb_array_elements_text(coalesce(w.followup->'work_days', '[0,1,2,3,4]'::jsonb))::int));
    v_key := w.id || ':' || v_day;

    insert into private.job_runs as j (job, run_key, status, attempts, leased_until, started_at)
    values ('digest', v_key, 'running', 1, p_now + interval '10 minutes', p_now)
    on conflict (job, run_key) do update
      set status = 'running', attempts = j.attempts + 1, leased_until = excluded.leased_until, error = null
      where j.status <> 'done' and j.leased_until < p_now and j.attempts < 3;
    continue when not found;

    v_posted := 0;
    begin
      for m in select x.user_id from public.memberships x where x.workspace_id = w.id and x.active order by x.created_at loop
        if private.post_digest(w.id, m.user_id, v_day, p_now) then v_posted := v_posted + 1; end if;
      end loop;
      update private.job_runs set status = 'done', posted = v_posted, finished_at = p_now
      where job = 'digest' and run_key = v_key;
      v_total := v_total + v_posted;
    exception when others then
      update private.job_runs set status = 'failed', error = left(sqlerrm, 500), finished_at = p_now
      where job = 'digest' and run_key = v_key;
    end;
  end loop;
  return v_total;
end $$;

-- "Show me my summary now": posts today's summary for the caller, once a day (same key as the job).
create or replace function public.my_digest_now()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  v_tz text;
  v_day date;
  v_posted boolean;
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  select w.timezone into v_tz from public.workspaces w where w.id = ws;
  v_day := (now() at time zone v_tz)::date;
  v_posted := private.post_digest(ws, auth.uid(), v_day, now());
  return jsonb_build_object('posted', v_posted,
    'empty', private.digest_for(ws, auth.uid(), v_day, now()) is null);
end $$;

-- ───────────────────────── grants ─────────────────────────

revoke all on function
  private.notify(uuid, uuid, text, text, jsonb), private.member_name(uuid, uuid), private.member_locale(uuid, uuid),
  private.task_card(public.tasks), private.request_card(public.requests),
  private.task_notices(), private.request_notices(),
  private.digest_for(uuid, uuid, date, timestamptz), private.post_digest(uuid, uuid, date, timestamptz),
  private.run_followups(timestamptz),
  public.create_request(uuid, text, text, text, uuid, jsonb, numeric, text, date),
  public.request_action(uuid, integer, text, text, uuid),
  public.set_request_route(text, uuid),
  public.set_followup_settings(integer, integer[], integer, integer),
  public.followup_settings(), public.my_digest_now()
  from public, anon;

grant execute on function
  public.create_request(uuid, text, text, text, uuid, jsonb, numeric, text, date),
  public.request_action(uuid, integer, text, text, uuid),
  public.set_request_route(text, uuid),
  public.set_followup_settings(integer, integer[], integer, integer),
  public.followup_settings(), public.my_digest_now()
  to authenticated;

-- ───────────────────────── schedule ─────────────────────────

-- Every 15 minutes, where pg_cron exists (Supabase). Local test databases without it skip this;
-- their tests call private.run_followups() directly.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('company-brain-followups', '*/15 * * * *', 'select private.run_followups()');
  end if;
end $$;

-- A task taken back with Undo (Phase 4) also takes back the notice its assignee got.
create or replace function private.task_notice_removed()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.messages m
  using public.conversations c
  where c.id = m.conversation_id and c.workspace_id = old.workspace_id and c.owner_id = old.assignee_id
    and m.author = 'system' and m.client_key = 'n:assigned:' || old.id;
  return null;
end $$;
create trigger tasks_notice_removed after delete on public.tasks
  for each row execute function private.task_notice_removed();
revoke all on function private.task_notice_removed() from public, anon;

-- «تراجع» on a request the chat just made (same rules as undo_chat_item): the creator, within
-- 30 minutes, before anyone acted on it. Its owner's notice goes with it.
create or replace function public.undo_request(p_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  me uuid := auth.uid();
  r public.requests;
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  select * into r from public.requests x where x.id = p_id and x.workspace_id = ws and x.creator_id = me for update;
  if r.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if r.version <> 1 or r.status not in ('submitted', 'assigned') or r.created_at < now() - interval '30 minutes' then
    raise exception 'too_late' using errcode = '22023';
  end if;
  delete from public.requests where id = r.id;
  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data)
  values (ws, me, 'request', r.id, 'undone', jsonb_build_object('title', left(r.title, 200)));
  update public.messages m
     set meta = jsonb_set(m.meta, '{cards}', (
           select jsonb_agg(case when c->>'id' = p_id::text then c || '{"undone": true}'::jsonb else c end)
             from jsonb_array_elements(m.meta->'cards') c)),
         updated_at = now()
   where m.workspace_id = ws
     and m.conversation_id = (select c.id from public.conversations c where c.workspace_id = ws and c.owner_id = me)
     and m.meta->'cards' @> jsonb_build_array(jsonb_build_object('id', p_id::text));
  return jsonb_build_object('id', p_id, 'type', 'request', 'undone', true);
end $$;

create or replace function private.request_notice_removed()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.messages m
  using public.conversations c
  where c.id = m.conversation_id and c.workspace_id = old.workspace_id and c.owner_id = old.owner_id
    and m.author = 'system' and m.client_key = 'n:req:' || old.id || ':' || old.owner_id;
  return null;
end $$;
create trigger requests_notice_removed after delete on public.requests
  for each row execute function private.request_notice_removed();

revoke all on function public.undo_request(uuid), private.request_notice_removed() from public, anon;
grant execute on function public.undo_request(uuid) to authenticated;
