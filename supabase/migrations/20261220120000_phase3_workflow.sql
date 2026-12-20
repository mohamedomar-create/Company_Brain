-- Phase 3 (items 20–25): workflow.
--   * knowledge_items: who confirmed it and when, how many answers used it (item 21).
--   * review_knowledge: records the confirmer; a confirmed note can be confirmed again (90-day re-check).
--   * review_bulk: publish/archive/confirm many notes in one go, each checked as if done one by one (item 20).
--   * knowledge_lookalikes: for drafts, the published note that already says nearly the same thing (item 20).
--   * note_used: an answer that cites notes counts one use for each (item 21).
--   * memberships.is_test: test accounts (@example.test) are kept out of team reports (item 23).
--   * week_changes: what changed in the last 7 days, for managers and admins (item 23).
--   * accounts.active: a customer can be archived; archived customers stop matching in chat (item 25).
--   * set_product_active: archiving a product is recorded as such (item 25).

-- ───────────────────────── knowledge: provenance and use ─────────────────────────

alter table public.knowledge_items
  add column verified_by uuid references auth.users(id),
  add column verified_at timestamptz,
  add column used_count integer not null default 0 check (used_count >= 0),
  add column last_used_at timestamptz;

-- Backfill from the history: the last confirmation of every note that is confirmed now.
update public.knowledge_items k
set verified_by = e.actor_id, verified_at = e.created_at
from (
  select distinct on (entity_id) entity_id, actor_id, created_at
  from public.events
  where entity = 'knowledge_item' and action in ('verify', 'approve_policy')
  order by entity_id, created_at desc
) e
where e.entity_id = k.id and k.verification = 'verified';

create or replace function public.review_knowledge(p_id uuid, p_action text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  v_role text := private.my_role();
  k public.knowledge_items;
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  if p_action not in ('publish', 'verify', 'unverify', 'approve_policy', 'archive', 'restore') then
    raise exception 'invalid' using errcode = '22023';
  end if;

  select * into k from public.knowledge_items i where i.id = p_id and i.workspace_id = ws for update;
  if k.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;

  if p_action = 'restore' then
    if v_role <> 'admin' then raise exception 'forbidden' using errcode = '42501'; end if;
    if k.status <> 'archived' then raise exception 'not_archived' using errcode = '22023'; end if;
    update public.knowledge_items
    set status = case when k.visibility = 'workspace' then 'published' else 'draft' end, updated_at = now()
    where id = k.id;
  elsif k.status not in ('draft', 'published') then
    raise exception 'stale_version' using errcode = '40001';
  elsif p_action = 'archive' then
    if not (v_role = 'admin' or (k.author_id = auth.uid() and k.status = 'draft')) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    update public.knowledge_items set status = 'archived', updated_at = now() where id = k.id;
  else
    if v_role <> 'admin' then raise exception 'forbidden' using errcode = '42501'; end if;
    if p_action = 'publish' then
      if k.kind in ('policy_draft', 'policy') then raise exception 'use_approve_policy' using errcode = '22023'; end if;
      if k.status <> 'draft' then raise exception 'not_draft' using errcode = '22023'; end if;
      update public.knowledge_items set status = 'published', visibility = 'workspace', updated_at = now()
      where id = k.id;
    elsif p_action = 'approve_policy' then
      if k.kind <> 'policy_draft' then raise exception 'not_a_policy' using errcode = '22023'; end if;
      update public.knowledge_items
      set kind = 'policy', status = 'published', visibility = 'workspace', verification = 'verified',
          verified_by = auth.uid(), verified_at = now(), updated_at = now()
      where id = k.id;
      if k.supersedes_id is not null then
        update public.knowledge_items set status = 'superseded', updated_at = now()
        where id = k.supersedes_id and status = 'published';
      end if;
    else
      if k.status <> 'published' then raise exception 'not_published' using errcode = '22023'; end if;
      -- Confirming again (already confirmed) restarts the 90-day clock.
      update public.knowledge_items
      set verification = case when p_action = 'verify' then 'verified' else 'unverified' end,
          verified_by = case when p_action = 'verify' then auth.uid() end,
          verified_at = case when p_action = 'verify' then now() end,
          updated_at = now()
      where id = k.id;
    end if;
  end if;

  select * into k from public.knowledge_items i where i.id = p_id;
  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data, source_message_id)
  values (ws, auth.uid(), 'knowledge_item', k.id, p_action,
          jsonb_build_object('kind', k.kind, 'status', k.status, 'verification', k.verification),
          k.source_message_id);
  return jsonb_build_object('id', k.id, 'status', k.status, 'kind', k.kind, 'verification', k.verification);
end $$;

-- Many notes at once. Each note goes through review_knowledge, so the rules are exactly the same;
-- a note that cannot take the action is skipped with its reason and the rest still go through.
create or replace function public.review_bulk(p_ids uuid[], p_action text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_done integer := 0;
  v_skipped jsonb := '[]';
begin
  if private.my_workspace_id() is null then raise exception 'not_member' using errcode = '42501'; end if;
  if p_action not in ('publish', 'archive', 'verify') then raise exception 'invalid' using errcode = '22023'; end if;
  if cardinality(p_ids) is null or cardinality(p_ids) = 0 or cardinality(p_ids) > 100 then
    raise exception 'invalid' using errcode = '22023';
  end if;
  foreach v_id in array (select array_agg(distinct x) from unnest(p_ids) x) loop
    begin
      perform public.review_knowledge(v_id, p_action);
      v_done := v_done + 1;
    exception when others then
      v_skipped := v_skipped || jsonb_build_object('id', v_id, 'reason', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('done', v_done, 'skipped', v_skipped);
end $$;

-- For each given draft: the published note in force that says nearly the same thing (trigram
-- similarity of the normalised text ≥ 0.5). Runs as the caller, so it only sees what they may read.
create or replace function public.knowledge_lookalikes(p_ids uuid[])
returns table (id uuid, similar_id uuid, similar_title text, score real)
language sql stable set search_path = ''
as $$
  select d.id, s.id, s.title, s.score
  from public.knowledge_items d
  cross join lateral (
    select p.id, p.title, extensions.similarity(p.search_text, d.search_text) as score
    from public.knowledge_items p
    where p.workspace_id = d.workspace_id and p.status = 'published' and p.id <> d.id
      and p.id is distinct from d.supersedes_id
      and p.search_text operator(extensions.%) d.search_text
      and extensions.similarity(p.search_text, d.search_text) >= 0.5
    order by 3 desc
    limit 1
  ) s
  where d.id = any(p_ids) and d.workspace_id = private.my_workspace_id()
$$;

-- An answer cited these notes: one use each (published notes of the caller's workspace only).
create or replace function public.note_used(p_ids uuid[])
returns integer language plpgsql security definer set search_path = ''
as $$
declare ws uuid := private.my_workspace_id(); v_n integer;
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  if cardinality(p_ids) > 10 then raise exception 'invalid' using errcode = '22023'; end if;
  update public.knowledge_items
  set used_count = used_count + 1, last_used_at = now()
  where workspace_id = ws and status = 'published' and id = any(p_ids);
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ───────────────────────── test accounts out of reports ─────────────────────────

alter table public.memberships add column is_test boolean not null default false;

create or replace function private.is_test_email(p_email text)
returns boolean language sql immutable set search_path = ''
as $$ select coalesce(lower(p_email) like '%@example.test', false) $$;

update public.memberships m set is_test = true
from auth.users u where u.id = m.user_id and private.is_test_email(u.email);

create or replace function private.membership_mark_test()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  new.is_test := coalesce((select private.is_test_email(u.email) from auth.users u where u.id = new.user_id), false);
  return new;
end $$;
create trigger memberships_mark_test before insert on public.memberships
  for each row execute function private.membership_mark_test();

-- What changed in the last 7 days that a manager would want to know: notes published, confirmed,
-- corrected or archived; opportunities opened, moved, won or lost; customers and products added or
-- merged. Admins see everyone; managers see their department and themselves. Test accounts are left out.
create or replace function public.week_changes()
returns table (at timestamptz, actor_name text, entity text, entity_id uuid, action text,
               label text, detail jsonb)
language sql stable security definer set search_path = ''
as $$
  select e.created_at, m.display_name, e.entity, e.entity_id, e.action,
    coalesce(k.title, a2.name || ' — ' || o.description, a.name, p.name, e.data->>'name'),
    e.data
  from public.events e
  join public.memberships m on m.workspace_id = e.workspace_id and m.user_id = e.actor_id
  left join public.knowledge_items k on e.entity = 'knowledge_item' and k.id = e.entity_id
  left join public.opportunities o on e.entity = 'opportunity' and o.id = e.entity_id
  left join public.accounts a2 on a2.id = o.account_id
  left join public.accounts a on e.entity = 'account' and a.id = e.entity_id
  left join public.products p on e.entity = 'product' and p.id = e.entity_id
  where e.workspace_id = private.my_workspace_id()
    and private.my_role() in ('manager', 'admin')
    and private.can_manage(e.actor_id)
    and not m.is_test
    and e.created_at >= now() - interval '7 days'
    and ((e.entity = 'knowledge_item' and e.action in ('publish', 'verify', 'approve_policy', 'corrected', 'archive'))
      or (e.entity = 'opportunity' and e.action in ('created', 'stage_changed'))
      or (e.entity in ('account', 'product') and e.action in ('created', 'merged', 'archived')))
  order by e.created_at desc
  limit 40
$$;

-- ───────────────────────── customers can be archived ─────────────────────────

alter table public.accounts add column active boolean not null default true;

create or replace function public.set_account_active(p_id uuid, p_active boolean)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare ws uuid := private.my_workspace_id(); a public.accounts;
begin
  if ws is null or private.my_role() <> 'admin' then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.accounts set active = p_active, updated_at = now()
  where id = p_id and workspace_id = ws returning * into a;
  if a.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data)
  values (ws, auth.uid(), 'account', a.id, case when p_active then 'restored' else 'archived' end,
          jsonb_build_object('name', a.name));
  return jsonb_build_object('id', a.id, 'active', a.active);
end $$;

-- Products the same way (update_product records only "updated", so the week view could not tell).
create or replace function public.set_product_active(p_id uuid, p_active boolean)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare ws uuid := private.my_workspace_id(); p public.products;
begin
  if ws is null or private.my_role() <> 'admin' then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.products set active = p_active, updated_at = now()
  where id = p_id and workspace_id = ws returning * into p;
  if p.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data)
  values (ws, auth.uid(), 'product', p.id, case when p_active then 'restored' else 'archived' end,
          jsonb_build_object('name', p.name));
  return jsonb_build_object('id', p.id, 'active', p.active);
end $$;

-- Same as before, but an archived customer neither matches nor is suggested.
create or replace function public.match_directory(p_text text)
returns table (kind text, id uuid, name text, matched text, match_length integer)
language sql stable set search_path = ''
as $$
  with t as (select ' ' || private.normalize_search(p_text) || ' ' as nt),
  entries as (
    select 'account'::text as kind, a.id, a.name, unnest(array[a.name] || a.aliases) as label
    from public.accounts a where a.workspace_id = private.my_workspace_id() and a.active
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

create or replace function public.find_accounts(p_hint text)
returns table (id uuid, name text, exact boolean, score real)
language sql stable set search_path = ''
as $$
  with h as (select private.normalize_search(p_hint) as nh)
  select a.id, a.name,
    exists (select 1 from unnest(array[a.name] || a.aliases) l where private.normalize_search(l) = h.nh) as exact,
    extensions.word_similarity(h.nh, a.search_text) as score
  from public.accounts a, h
  where a.workspace_id = private.my_workspace_id() and a.active and length(h.nh) >= 2
    and (a.search_text like '%' || h.nh || '%' or extensions.word_similarity(h.nh, a.search_text) >= 0.5)
  order by 3 desc, 4 desc, a.name
  limit 5
$$;

-- Adding a customer whose name is archived brings the archived one back instead of a second copy.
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
    if not a.active then
      update public.accounts set active = true, updated_at = now() where id = a.id;
      insert into public.events (workspace_id, actor_id, entity, entity_id, action, data)
      values (ws, auth.uid(), 'account', a.id, 'restored', jsonb_build_object('name', a.name));
    end if;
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

-- ───────────────────────── grants ─────────────────────────

revoke all on function private.is_test_email(text), private.membership_mark_test() from public, anon;
revoke all on function public.review_bulk(uuid[], text), public.knowledge_lookalikes(uuid[]),
  public.note_used(uuid[]), public.week_changes(), public.set_account_active(uuid, boolean),
  public.set_product_active(uuid, boolean) from public, anon;
grant execute on function public.review_bulk(uuid[], text), public.knowledge_lookalikes(uuid[]),
  public.note_used(uuid[]), public.week_changes(), public.set_account_active(uuid, boolean),
  public.set_product_active(uuid, boolean) to authenticated;
