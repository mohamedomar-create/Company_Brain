-- Phase 4 (chat): "Undo" on an item the chat just created.
--   undo_chat_item(type, id) takes back a task, an opportunity or a note that the caller created
--   in the last 30 minutes and that nobody has touched since. It is an undo, not a delete tool:
--     * task         → removed (only while still version 1 and not started)
--     * opportunity  → removed with its untouched follow-up tasks (only while version 1, stage identified)
--     * note         → archived (kept in history; never removes knowledge)
--   The chat card that announced the item is marked {"undone": true}, so a reload shows the same thing.
--   Anything else answers 'too_late' (older or changed) or 'not_found' (not yours / not there).

create or replace function public.undo_chat_item(p_type text, p_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  me uuid := auth.uid();
  v_title text;
  t public.tasks;
  o public.opportunities;
  k public.knowledge_items;
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  if p_type = 'task' then
    select * into t from public.tasks x where x.id = p_id and x.workspace_id = ws and x.creator_id = me for update;
    if t.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
    if t.version <> 1 or t.status not in ('open', 'pending_ack') or t.created_at < now() - interval '30 minutes' then
      raise exception 'too_late' using errcode = '22023';
    end if;
    v_title := t.title;
    delete from public.tasks where id = t.id;
  elsif p_type = 'opportunity' then
    select * into o from public.opportunities x where x.id = p_id and x.workspace_id = ws and x.owner_id = me for update;
    if o.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
    if o.version <> 1 or o.stage <> 'identified' or o.created_at < now() - interval '30 minutes'
       or exists (select 1 from public.tasks x where x.opportunity_id = o.id and x.workspace_id = ws
                   and (x.version <> 1 or x.creator_id <> me)) then
      raise exception 'too_late' using errcode = '22023';
    end if;
    v_title := o.description;
    delete from public.tasks where opportunity_id = o.id and workspace_id = ws;
    delete from public.opportunities where id = o.id;
  elsif p_type = 'knowledge_draft' then
    select * into k from public.knowledge_items x where x.id = p_id and x.workspace_id = ws and x.author_id = me for update;
    if k.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
    if k.status = 'archived' or k.created_at < now() - interval '30 minutes'
       or exists (select 1 from public.knowledge_items x where x.supersedes_id = k.id) then
      raise exception 'too_late' using errcode = '22023';
    end if;
    v_title := k.title;
    update public.knowledge_items set status = 'archived', updated_at = now() where id = k.id;
  else
    raise exception 'invalid' using errcode = '22023';
  end if;

  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data)
  values (ws, me, case p_type when 'knowledge_draft' then 'knowledge' else p_type end, p_id, 'undone',
          jsonb_build_object('title', left(v_title, 200)));

  -- The chat card that announced it now says it was undone (the caller's own conversation only).
  update public.messages m
     set meta = jsonb_set(m.meta, '{cards}', (
           select jsonb_agg(case when c->>'id' = p_id::text then c || '{"undone": true}'::jsonb else c end)
             from jsonb_array_elements(m.meta->'cards') c)),
         updated_at = now()
   where m.workspace_id = ws
     and m.conversation_id = (select c.id from public.conversations c where c.workspace_id = ws and c.owner_id = me)
     and m.meta->'cards' @> jsonb_build_array(jsonb_build_object('id', p_id::text));

  return jsonb_build_object('id', p_id, 'type', p_type, 'undone', true);
end $$;

revoke all on function public.undo_chat_item(text, uuid) from public, anon;
grant execute on function public.undo_chat_item(text, uuid) to authenticated;
