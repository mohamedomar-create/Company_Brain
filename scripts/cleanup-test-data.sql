-- ════════════════════════════════════════════════════════════════════════════
-- One-time cleanup of automated-test data (synthetic @example.test accounts).
--
-- HOW TO RUN (Supabase → SQL editor, as the database owner):
--   1. Paste the whole file and run it as is. It is a DRY RUN: nothing changes,
--      and the result lists what WOULD be removed, table by table.
--   2. Read the list. If it is right, change 'false' to 'true' on the line marked
--      ▶ APPLY below, and run the whole file again. It runs as one transaction:
--      either everything is removed or nothing is.
--
-- WHAT COUNTS AS TEST DATA
--   * accounts whose email ends in @example.test, and everything they own or created
--     (chats, notes, deals, tasks, requests, pending questions, AI usage rows, history events);
--   * notes carrying the browser-test markers "(اختبار <digits>)", "retry check <uuid>",
--     "offline <digits>", whoever saved them;
--   * newer versions of any of those notes;
--   * customers/products a test account created that no real deal uses;
--   * workspaces whose only members are test accounts.
-- A real note that a test account replaced is put back as the current version.
-- ════════════════════════════════════════════════════════════════════════════

select set_config('cleanup.apply', 'false', true);   -- ▶ APPLY: change 'false' to 'true' to delete

create temp table cleanup_users on commit drop as
  select id from auth.users where lower(email) like '%@example.test';

create temp table cleanup_ws on commit drop as
  select w.id from public.workspaces w
  where exists (select 1 from public.memberships m where m.workspace_id = w.id)
    and not exists (select 1 from public.memberships m
                    where m.workspace_id = w.id and m.user_id not in (select id from cleanup_users));

create temp table cleanup_conv on commit drop as
  select id from public.conversations
  where owner_id in (select id from cleanup_users) or workspace_id in (select id from cleanup_ws);

create temp table cleanup_msg on commit drop as
  select id from public.messages where conversation_id in (select id from cleanup_conv);

create temp table cleanup_ki on commit drop as
  with recursive seed as (
    select k.id from public.knowledge_items k
    where k.author_id in (select id from cleanup_users)
       or k.workspace_id in (select id from cleanup_ws)
       or k.source_message_id in (select id from cleanup_msg)
       or k.title || ' ' || k.content ~ '\(اختبار [0-9٠-٩]{6,}\)'
       or k.title || ' ' || k.content ~ 'retry check [0-9a-f]{8}-[0-9a-f-]{27}'
       or k.title || ' ' || k.content ~ 'offline [0-9]{10,}'
  ), chain as (
    select id from seed
    union
    select k.id from public.knowledge_items k join chain c on k.supersedes_id = c.id
  )
  select id from chain;

create temp table cleanup_opp on commit drop as
  select id from public.opportunities
  where owner_id in (select id from cleanup_users)
     or workspace_id in (select id from cleanup_ws)
     or source_message_id in (select id from cleanup_msg);

create temp table cleanup_task on commit drop as
  select id from public.tasks
  where assignee_id in (select id from cleanup_users) or creator_id in (select id from cleanup_users)
     or workspace_id in (select id from cleanup_ws)
     or opportunity_id in (select id from cleanup_opp)
     or source_message_id in (select id from cleanup_msg);

create temp table cleanup_req on commit drop as
  select id from public.requests
  where creator_id in (select id from cleanup_users) or workspace_id in (select id from cleanup_ws)
     or source_message_id in (select id from cleanup_msg);

create temp table cleanup_pending on commit drop as
  select id from public.pending_actions
  where user_id in (select id from cleanup_users) or workspace_id in (select id from cleanup_ws)
     or source_message_id in (select id from cleanup_msg);

create temp table cleanup_acc on commit drop as
  select a.id from public.accounts a
  where (a.created_by in (select id from cleanup_users) or a.workspace_id in (select id from cleanup_ws))
    and not exists (select 1 from public.opportunities o
                    where o.account_id = a.id and o.id not in (select id from cleanup_opp))
    and not exists (select 1 from public.requests r
                    where r.account_id = a.id and r.id not in (select id from cleanup_req));

create temp table cleanup_prod on commit drop as
  select p.id from public.products p
  where (p.created_by in (select id from cleanup_users) or p.workspace_id in (select id from cleanup_ws))
    and not exists (select 1 from public.opportunities o
                    where o.product_id = p.id and o.id not in (select id from cleanup_opp));

-- Real notes that a deleted note had replaced become current again.
create temp table cleanup_restore on commit drop as
  select k.supersedes_id as id from public.knowledge_items k
  where k.id in (select id from cleanup_ki) and k.supersedes_id is not null
    and k.supersedes_id not in (select id from cleanup_ki);

create temp table cleanup_events on commit drop as
  select e.id from public.events e
  where e.actor_id in (select id from cleanup_users)
     or e.workspace_id in (select id from cleanup_ws)
     or e.entity_id in (select id from cleanup_users union all select id from cleanup_ki
                        union all select id from cleanup_opp union all select id from cleanup_task
                        union all select id from cleanup_pending union all select id from cleanup_acc
                        union all select id from cleanup_req
                        union all select id from cleanup_prod)
     or e.source_message_id in (select id from cleanup_msg);

create temp table cleanup_report on commit drop as
  select * from (values
    (1,  'test accounts (@example.test)',         (select count(*) from cleanup_users)),
    (2,  'workspaces with only test members',     (select count(*) from cleanup_ws)),
    (3,  'invitations',                           (select count(*) from public.invitations
                                                     where lower(email) like '%@example.test'
                                                        or invited_by in (select id from cleanup_users)
                                                        or workspace_id in (select id from cleanup_ws))),
    (4,  'chats',                                 (select count(*) from cleanup_conv)),
    (5,  'chat messages',                         (select count(*) from cleanup_msg)),
    (6,  'notes (all versions)',                  (select count(*) from cleanup_ki)),
    (7,  'real notes restored as current',        (select count(*) from cleanup_restore)),
    (8,  'deals',                                 (select count(*) from cleanup_opp)),
    (9,  'tasks',                                 (select count(*) from cleanup_task)),
    (15, 'requests',                              (select count(*) from cleanup_req)),
    (10, 'pending questions',                     (select count(*) from cleanup_pending)),
    (11, 'customers',                             (select count(*) from cleanup_acc)),
    (12, 'products',                              (select count(*) from cleanup_prod)),
    (13, 'AI usage rows',                         (select count(*) from public.ai_usage
                                                     where user_id in (select id from cleanup_users)
                                                        or workspace_id in (select id from cleanup_ws))),
    (14, 'history events',                        (select count(*) from cleanup_events))
  ) as t(n, what, rows);

do $$
begin
  if current_setting('cleanup.apply') <> 'true' then
    return;  -- dry run
  end if;

  -- A real note replaced by a deleted version takes back that version's status (draft/published).
  update public.knowledge_items r
    set status = case when k.status = 'superseded' then 'published' else k.status end, updated_at = now()
    from public.knowledge_items k
    where r.id in (select id from cleanup_restore) and r.status = 'superseded'
      and k.supersedes_id = r.id and k.id in (select id from cleanup_ki);

  delete from public.pending_actions where id in (select id from cleanup_pending);
  delete from public.tasks where id in (select id from cleanup_task);
  delete from public.opportunities where id in (select id from cleanup_opp);
  -- Requests (added in Phase 5).
  if to_regclass('public.requests') is not null then
    delete from public.requests where id in (select id from cleanup_req);
    -- A real person's request that a test account was handling goes back to waiting for an owner.
    update public.requests set owner_id = null, updated_at = now(),
      status = case when status in ('assigned', 'in_progress') then 'submitted' else status end
      where owner_id in (select id from cleanup_users);
    delete from public.request_routes
      where owner_id in (select id from cleanup_users) or workspace_id in (select id from cleanup_ws);
  end if;
  update public.knowledge_items set supersedes_id = null where id in (select id from cleanup_ki);
  delete from public.knowledge_items where id in (select id from cleanup_ki);
  update public.accounts set owner_id = null where owner_id in (select id from cleanup_users);
  delete from public.accounts where id in (select id from cleanup_acc);
  delete from public.products where id in (select id from cleanup_prod);
  delete from public.ai_usage
    where user_id in (select id from cleanup_users) or workspace_id in (select id from cleanup_ws);
  -- Assistant failure log (added in Phase 1; skipped if this database does not have it yet).
  if to_regclass('public.ai_failures') is not null then
    execute 'delete from public.ai_failures where user_id in (select id from cleanup_users)
             or workspace_id in (select id from cleanup_ws)';
  end if;
  update public.messages set reply_to = null where id in (select id from cleanup_msg);
  delete from public.messages where id in (select id from cleanup_msg);
  delete from public.conversations where id in (select id from cleanup_conv);

  -- History is append-only for the app; the owner lifts that rule for this one statement.
  alter table public.events disable trigger events_no_update_delete;
  delete from public.events where id in (select id from cleanup_events);
  alter table public.events enable trigger events_no_update_delete;

  delete from public.invitations
    where lower(email) like '%@example.test' or invited_by in (select id from cleanup_users)
       or workspace_id in (select id from cleanup_ws);
  delete from public.memberships where user_id in (select id from cleanup_users);
  delete from auth.users where id in (select id from cleanup_users);
  delete from public.ai_budget where workspace_id in (select id from cleanup_ws);
  delete from public.workspaces where id in (select id from cleanup_ws);
end $$;

select n, what,
       rows as "rows",
       case when current_setting('cleanup.apply') = 'true' then 'removed' else 'would be removed (dry run)' end as result
from cleanup_report order by n;
