-- Fix after M2 went live (2026-12-16):
-- 1. The applied copy of private.normalize_search removed U+064B–U+0670, a range that also
--    contains the Arabic digits ٠–٩ (U+0660–U+0669), so numbers written in Arabic digits were
--    dropped from the search index. The character class is now written with \u escapes
--    (ASCII only, so it cannot be changed by copy/paste) and the index is rebuilt.
-- 2. review_knowledge gets a 'restore' action (admin) for archived items, so an archive
--    by mistake can be undone. The item returns to published if it was shared with the
--    workspace, otherwise to draft.

create or replace function private.normalize_search(p text)
returns text language sql immutable parallel safe set search_path = ''
as $$
  select btrim(regexp_replace(
    regexp_replace(
      translate(
        regexp_replace(lower(coalesce(p, '')), '[\u064B-\u065F\u0670\u0640]', '', 'g'),
        'أإآٱىةؤئ٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹',
        'اااايهوي01234567890123456789'),
      '[[:punct:]،؛؟«»…–—]', ' ', 'g'),
    '\s+', ' ', 'g'))
$$;

-- Stored generated columns are recomputed on update: rebuild search_text for every row.
update public.knowledge_items set title = title;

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
      if k.kind = 'policy_draft' then raise exception 'use_approve_policy' using errcode = '22023'; end if;
      update public.knowledge_items set status = 'published', visibility = 'workspace', updated_at = now()
      where id = k.id;
    elsif p_action = 'approve_policy' then
      if k.kind <> 'policy_draft' then raise exception 'not_a_policy' using errcode = '22023'; end if;
      update public.knowledge_items
      set kind = 'policy', status = 'published', visibility = 'workspace', verification = 'verified',
          updated_at = now()
      where id = k.id;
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
