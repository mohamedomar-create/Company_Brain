-- Phase 1: one fact per note, one publishing rule.
--
--   * The note's TEXT is the fact. Its title is always made from the text's first line
--     (private.note_title, same rule as noteTitle() in lib/domain/chat.ts); the p_title
--     arguments are kept for compatibility and ignored. A title can never disagree with its text.
--   * A correction must change the text. Same text → nothing changes (no title-only edits).
--   * Publishing rule (same words in Settings and in every save reply: pubRule in lib/i18n.ts):
--       - an admin's note is published at once;
--       - an employee's note is a draft until an admin publishes it;
--       - a policy, from anyone, is a draft until an admin approves it («اعتماد»);
--       - a correction of a published policy is a new policy draft: the approved text stays
--         the answer until the new text is approved, then the old one is superseded.

create or replace function private.note_title(p_content text)
returns text language sql immutable set search_path = ''
as $$
  with l as (
    select btrim(split_part(btrim(coalesce(p_content, ''), E' \t\r\n'), E'\n', 1), E' \t\r') as line
  ), c as (
    select line, left(line, 60) as cut from l
  ), s as (
    select line, cut,
           case when position(' ' in reverse(cut)) = 0 then -1
                else char_length(cut) - position(' ' in reverse(cut)) end as space
    from c
  )
  select case when char_length(line) <= 60 then line
              when space > 30 then left(cut, space) || '…'
              else cut || '…' end
  from s
$$;

-- Draft or published for a new note, by who writes it and what it is.
create or replace function private.initial_status(p_role text, p_kind text)
returns text language sql immutable set search_path = ''
as $$ select case when p_role = 'admin' and p_kind not in ('policy_draft', 'policy') then 'published' else 'draft' end $$;

create or replace function public.save_knowledge_draft(
  p_source_message_id uuid, p_title text, p_content text, p_kind text default 'observation')
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  v_role text := private.my_role();
  v_key text := 'msg:' || p_source_message_id::text || ':note';
  v_content text := btrim(coalesce(p_content, ''), E' \t\r\n');
  v_publish boolean;
  item public.knowledge_items;
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  if p_kind not in ('observation', 'experience', 'policy_draft', 'document_excerpt') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if length(v_content) = 0 or length(v_content) > 4000 then raise exception 'invalid' using errcode = '22023'; end if;

  if not exists (
    select 1 from public.messages m join public.conversations c on c.id = m.conversation_id
    where m.id = p_source_message_id and m.author = 'user'
      and c.owner_id = auth.uid() and c.workspace_id = ws
  ) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  v_publish := private.initial_status(v_role, p_kind) = 'published';

  insert into public.knowledge_items
    (workspace_id, author_id, title, content, kind, status, visibility, source_message_id, idem_key)
  values (ws, auth.uid(), private.note_title(v_content), v_content, p_kind,
          case when v_publish then 'published' else 'draft' end,
          case when v_publish then 'workspace' else 'private' end,
          p_source_message_id, v_key)
  on conflict (workspace_id, idem_key) do nothing
  returning * into item;

  if item.id is null then
    select * into item from public.knowledge_items k where k.workspace_id = ws and k.idem_key = v_key;
    return jsonb_build_object('id', item.id, 'title', item.title, 'status', item.status,
                              'kind', item.kind, 'duplicate', true);
  end if;

  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data, source_message_id)
  values (ws, auth.uid(), 'knowledge_item', item.id,
          case when v_publish then 'published_created' else 'draft_created' end,
          jsonb_build_object('kind', item.kind), p_source_message_id);
  return jsonb_build_object('id', item.id, 'title', item.title, 'status', item.status,
                            'kind', item.kind, 'duplicate', false);
end $$;

create or replace function public.correct_knowledge(p_id uuid, p_title text, p_content text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  v_role text := private.my_role();
  old public.knowledge_items;
  item public.knowledge_items;
  v_content text := btrim(coalesce(p_content, ''), E' \t\r\n');
  v_policy_change boolean;
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  if length(v_content) = 0 or length(v_content) > 4000 then
    raise exception 'invalid' using errcode = '22023';
  end if;

  select * into old from public.knowledge_items k where k.id = p_id and k.workspace_id = ws for update;
  if old.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if old.status = 'superseded' then raise exception 'stale_version' using errcode = '40001'; end if;
  if old.status = 'archived' then raise exception 'not_editable' using errcode = '42501'; end if;
  -- Authors correct their own drafts; published knowledge is corrected by an admin.
  if not (v_role = 'admin' or (old.author_id = auth.uid() and old.status = 'draft')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- The text is the fact: without a text change there is nothing to correct.
  if v_content = old.content then
    return jsonb_build_object('id', old.id, 'title', old.title, 'changed', false, 'status', old.status);
  end if;

  v_policy_change := old.kind = 'policy' and old.status = 'published';
  if v_policy_change and exists (
    select 1 from public.knowledge_items k where k.supersedes_id = old.id and k.status = 'draft'
  ) then
    raise exception 'pending_change' using errcode = '23505';
  end if;
  if v_policy_change then
    -- An earlier proposal that was archived no longer counts as this policy's successor.
    update public.knowledge_items set supersedes_id = null
    where supersedes_id = old.id and status = 'archived';
  end if;

  insert into public.knowledge_items
    (workspace_id, author_id, title, content, kind, status, visibility, verification,
     source_message_id, idem_key, observed_at, supersedes_id)
  values (ws, old.author_id, private.note_title(v_content), v_content,
          case when v_policy_change then 'policy_draft' else old.kind end,
          case when v_policy_change then 'draft' else old.status end,
          case when v_policy_change then 'private' else old.visibility end,
          case when v_role = 'admin' and not v_policy_change then old.verification else 'unverified' end,
          old.source_message_id, 'correct:' || old.id::text || ':' || md5(v_content), now(), old.id)
  returning * into item;

  -- A policy stays in force until its new text is approved (review_knowledge 'approve_policy').
  if not v_policy_change then
    update public.knowledge_items set status = 'superseded', updated_at = now() where id = old.id;
  end if;

  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data, source_message_id)
  values (ws, auth.uid(), 'knowledge_item', item.id,
          case when v_policy_change then 'policy_change_proposed' else 'corrected' end,
          jsonb_build_object('previous_id', old.id, 'title_before', old.title, 'title_after', item.title),
          old.source_message_id);
  return jsonb_build_object('id', item.id, 'title', item.title, 'changed', true, 'status', item.status);
end $$;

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
      -- A policy becomes official only through approve_policy.
      if k.kind in ('policy_draft', 'policy') then raise exception 'use_approve_policy' using errcode = '22023'; end if;
      update public.knowledge_items set status = 'published', visibility = 'workspace', updated_at = now()
      where id = k.id;
    elsif p_action = 'approve_policy' then
      if k.kind <> 'policy_draft' then raise exception 'not_a_policy' using errcode = '22023'; end if;
      update public.knowledge_items
      set kind = 'policy', status = 'published', visibility = 'workspace', verification = 'verified',
          updated_at = now()
      where id = k.id;
      -- The policy text it replaces stops being the answer now, not before.
      if k.supersedes_id is not null then
        update public.knowledge_items set status = 'superseded', updated_at = now()
        where id = k.supersedes_id and status = 'published';
      end if;
    else
      if k.status <> 'published' then raise exception 'not_published' using errcode = '22023'; end if;
      update public.knowledge_items
      set verification = case when p_action = 'verify' then 'verified' else 'unverified' end, updated_at = now()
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

revoke all on function private.note_title(text), private.initial_status(text, text) from public, anon;
