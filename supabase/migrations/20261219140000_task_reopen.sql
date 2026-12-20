-- Phase 2 (item 13): completing a task can be undone.
--   * New task_action 'reopen': the assignee puts a done task back to the status it had before
--     it was completed (open or in_progress, read from the 'complete' event), clears done_at and
--     the completion note. Cancelled tasks stay cancelled.
--   * Everything else is unchanged from the work_engine version.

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
  if p_action not in ('acknowledge', 'start', 'complete', 'cancel', 'reschedule', 'reopen') then
    raise exception 'invalid' using errcode = '22023';
  end if;
  select * into t from public.tasks x where x.id = p_id and x.workspace_id = ws for update;
  if t.id is null or not (t.assignee_id = auth.uid() or t.creator_id = auth.uid() or private.can_manage(t.assignee_id)) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if t.version <> p_version then raise exception 'stale_version' using errcode = '40001'; end if;

  if p_action = 'reopen' then
    if t.assignee_id <> auth.uid() then raise exception 'forbidden' using errcode = '42501'; end if;
    if t.status <> 'done' then raise exception 'invalid_transition' using errcode = '22023'; end if;
    select coalesce((select e.data->>'from' from public.events e
                      where e.entity = 'task' and e.entity_id = t.id and e.action = 'complete'
                      order by e.created_at desc limit 1), 'open')
      into v_status;
    if v_status not in ('open', 'in_progress') then v_status := 'open'; end if;
  else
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
  end if;

  update public.tasks set
    status = v_status,
    acknowledged_at = case when p_action = 'acknowledge' then now() else acknowledged_at end,
    completion_note = case when p_action = 'complete' then nullif(left(trim(coalesce(p_note, '')), 1000), '')
                           when p_action = 'reopen' then null else completion_note end,
    due_on = case when p_action = 'reschedule' then p_due_on else due_on end,
    done_at = case when v_status = 'done' then now() when p_action = 'reopen' then null else done_at end,
    version = t.version + 1, updated_at = now()
  where id = t.id;
  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data)
  values (ws, auth.uid(), 'task', t.id, p_action,
          jsonb_build_object('from', t.status, 'to', v_status, 'due_on',
                             case when p_action = 'reschedule' then p_due_on else t.due_on end));
  return jsonb_build_object('id', t.id, 'version', t.version + 1, 'status', v_status);
end $$;
