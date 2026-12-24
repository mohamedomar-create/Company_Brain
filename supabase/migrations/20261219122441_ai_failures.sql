-- Phase 1: every time the assistant could not help (not set up, budget used up, provider error),
-- the server records why. Admins see the reasons in Settings and a banner when it is down.
-- Only reason codes are stored: never prompts, messages or keys.

create table public.ai_failures (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id),
  user_id uuid,
  purpose text not null check (purpose ~ '^[a-z_.]{1,40}$'),
  reason text not null check (reason ~ '^[a-z0-9_]{1,40}$'),
  created_at timestamptz not null default now()
);
create index ai_failures_recent on public.ai_failures (workspace_id, created_at desc);

alter table public.ai_failures enable row level security;
create policy ai_failures_read on public.ai_failures for select to authenticated
  using (workspace_id = private.my_workspace_id() and private.my_role() = 'admin');
grant select on public.ai_failures to authenticated;

create or replace function public.ai_log_failure(
  p_server_secret text, p_workspace_id uuid, p_user_id uuid, p_purpose text, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform private.check_server_secret(p_server_secret);
  insert into public.ai_failures (workspace_id, user_id, purpose, reason)
  values (p_workspace_id, p_user_id, left(p_purpose, 40), left(p_reason, 40));
end $$;

revoke all on function public.ai_log_failure(text, uuid, uuid, text, text) from public, anon;
grant execute on function public.ai_log_failure(text, uuid, uuid, text, text) to authenticated;
