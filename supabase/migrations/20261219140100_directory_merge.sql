-- Phase 2 (item 8): one customer, one name — whatever the spelling.
--
-- Matching and the unique name index already ignore spelling variants (private.normalize_search:
-- ى/ي, أ/إ/آ/ا, ة/ه, diacritics, Arabic digits), so «مستشفى النيل» and «مستشفي النيل» are one customer.
-- This adds what was missing:
--   * private.name_key: a looser key for spotting *possible* duplicates the index cannot block —
--     «مستشفى النيل» / «النيل» / «مستشفي  النيل» — ignoring a leading «مستشفى/عيادة/hospital/clinic»,
--     the article «ال» and spaces.
--   * public.directory_duplicates(): pairs an admin may want to merge (same key, or one key inside
--     the other). Runs as the caller; RLS applies.
--   * public.merge_directory(kind, keep, drop): admin only. Moves every opportunity to the kept entry,
--     keeps the dropped name as another name (so chat still recognises it), deletes the duplicate.

create or replace function private.name_key(p text)
returns text language sql immutable parallel safe set search_path = ''
as $$
  select replace(
    regexp_replace(
      regexp_replace(private.normalize_search(p), '^(مستشفي|مستشفا|عياده|hospital|clinic)\s+', ''),
      '(^|\s)ال(?=\S{2,})', '\1', 'g'),
    ' ', '')
$$;

create or replace function public.directory_duplicates()
returns table (kind text, keep_id uuid, keep_name text, drop_id uuid, drop_name text)
language sql stable set search_path = ''
as $$
  with e as (
    select 'account'::text as kind, a.id, a.name, a.created_at, private.name_key(a.name) as k
    from public.accounts a where a.workspace_id = private.my_workspace_id()
    union all
    select 'product', p.id, p.name, p.created_at, private.name_key(p.name)
    from public.products p where p.workspace_id = private.my_workspace_id()
  )
  -- Keep the older entry; offer to fold the newer one into it.
  select x.kind, x.id, x.name, y.id, y.name
  from e x join e y on x.kind = y.kind and x.id <> y.id
    and (x.created_at, x.id) < (y.created_at, y.id)
    and length(x.k) >= 3 and length(y.k) >= 3
    and (x.k = y.k or x.k like '%' || y.k || '%' or y.k like '%' || x.k || '%')
  order by x.kind, x.name, y.name
  limit 50
$$;

create or replace function public.merge_directory(p_kind text, p_keep uuid, p_drop uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  k_name text; k_aliases text[]; d_name text; d_aliases text[];
  v_aliases text[];
  v_moved integer;
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  if private.my_role() <> 'admin' then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_kind not in ('account', 'product') or p_keep = p_drop then raise exception 'invalid' using errcode = '22023'; end if;

  if p_kind = 'account' then
    select name, aliases into k_name, k_aliases from public.accounts where id = p_keep and workspace_id = ws for update;
    select name, aliases into d_name, d_aliases from public.accounts where id = p_drop and workspace_id = ws for update;
  else
    select name, aliases into k_name, k_aliases from public.products where id = p_keep and workspace_id = ws for update;
    select name, aliases into d_name, d_aliases from public.products where id = p_drop and workspace_id = ws for update;
  end if;
  if k_name is null or d_name is null then raise exception 'not_found' using errcode = 'P0002'; end if;

  -- Every other name of both, plus the dropped name itself, minus the kept name: at most 20.
  select coalesce(array_agg(a order by ord), '{}') into v_aliases from (
    select distinct on (private.normalize_search(a)) a, ord
    from unnest(k_aliases || array[d_name] || d_aliases) with ordinality as u(a, ord)
    where btrim(a) <> '' and private.normalize_search(a) <> private.normalize_search(k_name)
    order by private.normalize_search(a), ord
  ) s;
  v_aliases := v_aliases[1:20];

  if p_kind = 'account' then
    update public.opportunities set account_id = p_keep, version = version + 1, updated_at = now()
    where workspace_id = ws and account_id = p_drop;
    get diagnostics v_moved = row_count;
    delete from public.accounts where id = p_drop and workspace_id = ws;
    update public.accounts set aliases = v_aliases, updated_at = now() where id = p_keep;
  else
    update public.opportunities set product_id = p_keep, version = version + 1, updated_at = now()
    where workspace_id = ws and product_id = p_drop;
    get diagnostics v_moved = row_count;
    delete from public.products where id = p_drop and workspace_id = ws;
    update public.products set aliases = v_aliases, updated_at = now() where id = p_keep;
  end if;

  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data)
  values (ws, auth.uid(), p_kind, p_keep, 'merged',
          jsonb_build_object('dropped_id', p_drop, 'dropped_name', d_name, 'moved', v_moved));
  return jsonb_build_object('id', p_keep, 'name', k_name, 'aliases', to_jsonb(v_aliases), 'moved', v_moved);
end $$;

revoke all on function private.name_key(text) from public, anon;
revoke all on function public.directory_duplicates(), public.merge_directory(text, uuid, uuid) from public, anon;
grant execute on function private.name_key(text), public.directory_duplicates(), public.merge_directory(text, uuid, uuid) to authenticated;
