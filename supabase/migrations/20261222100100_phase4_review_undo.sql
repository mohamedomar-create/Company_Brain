-- Phase 4: a 5-second "Undo" after publishing or archiving notes (one or many).
--   * review_knowledge (unchanged rules) now also records the state before the change
--     (from_status, from_visibility) in its event, so the change can be taken back exactly.
--   * undo_review(ids) takes back the caller's own last publish/archive of each note, only within
--     2 minutes and only if nothing happened to the note since. Returns how many were taken back.
create or replace function public.review_knowledge(p_id uuid, p_action text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  v_role text := private.my_role();
  k public.knowledge_items;
  v_from_status text;
  v_from_visibility text;
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  if p_action not in ('publish', 'verify', 'unverify', 'approve_policy', 'archive', 'restore') then
    raise exception 'invalid' using errcode = '22023';
  end if;

  select * into k from public.knowledge_items i where i.id = p_id and i.workspace_id = ws for update;
  if k.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  v_from_status := k.status;
  v_from_visibility := k.visibility;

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
          jsonb_build_object('kind', k.kind, 'status', k.status, 'verification', k.verification,
                             'from_status', v_from_status, 'from_visibility', v_from_visibility),
          k.source_message_id);
  return jsonb_build_object('id', k.id, 'status', k.status, 'kind', k.kind, 'verification', k.verification);
end $$;

create or replace function public.undo_review(p_ids uuid[])
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  v_id uuid;
  e public.events;
  k public.knowledge_items;
  n integer := 0;
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  if coalesce(array_length(p_ids, 1), 0) > 100 then raise exception 'invalid' using errcode = '22023'; end if;
  foreach v_id in array coalesce(p_ids, '{}') loop
    select * into k from public.knowledge_items i where i.id = v_id and i.workspace_id = ws for update;
    continue when k.id is null;
    -- The newest event on the note must be this person's publish/archive, from the last 2 minutes.
    select * into e from public.events x
     where x.workspace_id = ws and x.entity = 'knowledge_item' and x.entity_id = k.id
     order by x.id desc limit 1;
    continue when e.id is null or e.actor_id is distinct from auth.uid() or e.action not in ('publish', 'archive')
      or e.created_at < now() - interval '2 minutes' or e.data->>'from_status' is null
      or k.status is distinct from e.data->>'status';
    update public.knowledge_items
       set status = e.data->>'from_status', visibility = coalesce(e.data->>'from_visibility', visibility), updated_at = now()
     where id = k.id;
    insert into public.events (workspace_id, actor_id, entity, entity_id, action, data)
    values (ws, auth.uid(), 'knowledge_item', k.id, 'undo_' || e.action,
            jsonb_build_object('status', e.data->>'from_status'));
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function public.undo_review(uuid[]) from public, anon;
grant execute on function public.undo_review(uuid[]) to authenticated;
