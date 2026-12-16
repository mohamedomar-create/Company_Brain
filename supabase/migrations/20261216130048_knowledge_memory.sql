-- M2 knowledge memory: permission-aware keyword search, correction versions, review/publishing,
-- founder notes vs policy approval.
--
-- Rules (docs/DECISIONS.md ADR-020..ADR-024):
--   * Search runs as the caller (RLS applies) and only returns current versions that are
--     published, or the caller's own drafts. Never another workspace, never others' drafts.
--   * A correction never edits a row: it inserts a new version (supersedes_id) and marks the old
--     one 'superseded'. History is kept and readable under the same rules.
--   * Employee notes start as private drafts; an admin publishes them. Admin notes are published
--     directly (founder experience). Policies are always drafts until an admin approves them.

create extension if not exists pg_trgm with schema extensions;

-- ───────────────────────── normalization ─────────────────────────

-- Search-only normalization. The original text is always kept as written.
--   * lower case (English)  * remove Arabic diacritics and tatweel
--   * أ إ آ ٱ → ا   ى → ي   ة → ه   ؤ → و   ئ → ي   * Arabic/Persian digits → 0-9
--   * punctuation → space, collapse spaces
create or replace function private.normalize_search(p text)
returns text language sql immutable parallel safe set search_path = ''
as $$
  select btrim(regexp_replace(
    regexp_replace(
      translate(
        regexp_replace(lower(coalesce(p, '')), '[ً-ٰٟـ]', '', 'g'),
        'أإآٱىةؤئ٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹',
        'اااايهوي01234567890123456789'),
      '[[:punct:]،؛؟«»…–—]', ' ', 'g'),
    '\s+', ' ', 'g'))
$$;

-- Query terms: normalized words minus question/filler words, with common Arabic prefixes
-- (و ب ف ك + ال, لل, ال, single ل ب و) removed so "بالمستشفى" also finds "المستشفى".
-- Matching is by substring, so a shorter term only widens the match.
create or replace function private.search_terms(p_query text)
returns text[] language sql immutable parallel safe set search_path = ''
as $$
  select coalesce(array_agg(distinct t), '{}')
  from (
    select case
        -- light English stemming: returned → return, ventilators → ventilator
        when w ~ '^[a-z]+$' and length(w) >= 6 and w ~ '(ing|ed)$' then regexp_replace(w, '(ing|ed)$', '')
        when w ~ '^[a-z]+$' and length(w) >= 5 and w ~ '[^s]s$' then left(w, -1)
        -- Arabic: after an optional و/ف, strip بال كال ال لل or a single ل ب
        when w2 ~ '^(بال|كال)' and length(w2) >= 6 then substr(w2, 4)
        when w2 ~ '^(ال|لل)' and length(w2) >= 5 then substr(w2, 3)
        when w2 ~ '^[لب]' and length(w2) >= 5 then substr(w2, 2)
        else w2
      end as t, w
    from regexp_split_to_table(private.normalize_search(p_query), ' ') as w,
      lateral (select case when w ~ '^[وف]' and length(w) >= 5 then substr(w, 2) else w end as w2) x
  ) s
  where length(t) >= 2
    and w <> all (array[
      -- Arabic (normalized spelling) question and filler words
      'ال','ايه','اي','ايش','شو','قد','اد','انهي','ايوا',
      'مين','فين','امتي','ازاي','ليه','كام','هل','هو','هي','هم','ده','دي','دا',
      'دول','دلوقتي','عن','علي','في','من','مع','الي','اللي','الذي','التي','احنا','انا','انت','انتو',
      'عندنا','عندك','عند','نعرف','نعرفه','نعرفها','اعرف','تعرف','يعرف','عايز','عاوز','محتاج','ممكن',
      'لو','بس','او','ثم','كل','يا','كده','كدا','قبل','بعد','عنه','عنها','عنهم','فيه','فيها','ليها',
      'له','لها','هنا','كان','كانت','يكون','بيكون','حد','حاجه','حاجات','معلومه','معلومات','موضوع',
      'بخصوص','بالنسبه','خبره','خبرتنا','تجربه','تجربتنا','قولي','قول','ابحث','دور','وايه',
      'المسجل','مسجل','مسجله','عندكو','عرفني','فكرني','لا','مش','كمان','برضه','بتاع','بتاعه',
      -- English
      'what','whats','who','where','when','why','how','do','does','did','we','i','you','know','about',
      'the','a','an','of','to','in','on','for','with','is','are','was','were','any','our','us','me',
      'tell','info','information','there','it','this','that','and','or','have','has','anything','saved',
      'note','notes','search','find'
    ])
$$;

-- ───────────────────────── table changes ─────────────────────────

alter table public.knowledge_items
  drop constraint knowledge_items_status_check,
  add constraint knowledge_items_status_check
    check (status in ('draft', 'published', 'archived', 'superseded')),
  add column search_text text
    generated always as (private.normalize_search(title || ' ' || content)) stored;

create index knowledge_items_search on public.knowledge_items
  using gin (search_text extensions.gin_trgm_ops);
create index knowledge_items_current on public.knowledge_items (workspace_id, status, updated_at desc);
-- A version can be corrected once: no forks in the history.
create unique index knowledge_items_one_successor on public.knowledge_items (supersedes_id)
  where supersedes_id is not null;

-- Readers: own items (any status), published workspace knowledge and its history,
-- and admins (who review drafts). Others' drafts stay private.
drop policy knowledge_read on public.knowledge_items;
create policy knowledge_read on public.knowledge_items for select to authenticated
  using (workspace_id = private.my_workspace_id() and (
    author_id = auth.uid()
    or (status in ('published', 'superseded') and visibility = 'workspace')
    or private.my_role() = 'admin'));

-- ───────────────────────── RPC: capture ─────────────────────────

-- Same signature as M1. Changes: admin notes are published directly (founder experience),
-- policies are always drafts until approved, and the result includes the status.
create or replace function public.save_knowledge_draft(
  p_source_message_id uuid, p_title text, p_content text, p_kind text default 'observation')
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  v_role text := private.my_role();
  v_key text := 'msg:' || p_source_message_id::text || ':note';
  v_publish boolean;
  item public.knowledge_items;
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  if p_kind not in ('observation', 'experience', 'policy_draft', 'document_excerpt') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.messages m join public.conversations c on c.id = m.conversation_id
    where m.id = p_source_message_id and m.author = 'user'
      and c.owner_id = auth.uid() and c.workspace_id = ws
  ) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  v_publish := v_role = 'admin' and p_kind <> 'policy_draft';

  insert into public.knowledge_items
    (workspace_id, author_id, title, content, kind, status, visibility, source_message_id, idem_key)
  values (ws, auth.uid(), left(trim(p_title), 200), trim(p_content), p_kind,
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

-- ───────────────────────── RPC: search (runs as the caller; RLS applies) ─────────────────────────

create or replace function public.search_knowledge(p_query text, p_limit integer default 5)
returns table (
  id uuid, title text, content text, kind text, status text, verification text,
  observed_at timestamptz, updated_at timestamptz, corrected boolean, author_name text,
  hits integer, terms integer, score real)
language sql stable set search_path = ''
as $$
  with q as (
    select private.normalize_search(p_query) as nq, private.search_terms(p_query) as terms
  ),
  cand as (
    select k.*,
      (select count(*)::int from unnest(q.terms) t where k.search_text like '%' || t || '%') as hits,
      cardinality(q.terms) as n_terms,
      extensions.word_similarity(q.nq, k.search_text) as sim
    from public.knowledge_items k, q
    where k.workspace_id = private.my_workspace_id()
      and k.status in ('draft', 'published')
      and (k.status = 'published' or k.author_id = auth.uid())
      and cardinality(q.terms) > 0
  )
  select c.id, c.title, c.content, c.kind, c.status, c.verification, c.observed_at, c.updated_at,
         c.supersedes_id is not null, m.display_name, c.hits, c.n_terms,
         (c.hits::real / c.n_terms) + c.sim
  from cand c
  left join public.memberships m on m.workspace_id = c.workspace_id and m.user_id = c.author_id
  -- Abstain unless most query terms match (any match for 1–2 term queries). Tuned on tests/benchmark.
  where c.hits > 0 and (c.hits * 2 > c.n_terms or c.n_terms <= 2)
  order by c.hits desc, c.sim desc, c.observed_at desc
  limit least(greatest(coalesce(p_limit, 5), 1), 5)
$$;

-- Versions of one item, newest first (runs as the caller; RLS applies to every version).
create or replace function public.knowledge_history(p_id uuid)
returns table (id uuid, title text, content text, status text, verification text,
               created_at timestamptz, supersedes_id uuid)
language sql stable set search_path = ''
as $$
  with recursive chain as (
    select k.id, k.title, k.content, k.status, k.verification, k.created_at, k.supersedes_id, 0 as depth
    from public.knowledge_items k where k.id = p_id
    union all
    select k.id, k.title, k.content, k.status, k.verification, k.created_at, k.supersedes_id, c.depth + 1
    from public.knowledge_items k join chain c on k.id = c.supersedes_id
    where c.depth < 50
  )
  select id, title, content, status, verification, created_at, supersedes_id from chain order by depth
$$;

-- ───────────────────────── RPC: correction (new version) ─────────────────────────

create or replace function public.correct_knowledge(p_id uuid, p_title text, p_content text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  v_role text := private.my_role();
  old public.knowledge_items;
  item public.knowledge_items;
  v_title text := left(trim(coalesce(p_title, '')), 200);
  v_content text := trim(coalesce(p_content, ''));
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  if length(v_title) = 0 or length(v_content) = 0 or length(v_content) > 4000 then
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
  if v_title = old.title and v_content = old.content then
    return jsonb_build_object('id', old.id, 'title', old.title, 'changed', false);
  end if;

  insert into public.knowledge_items
    (workspace_id, author_id, title, content, kind, status, visibility, verification,
     source_message_id, idem_key, observed_at, supersedes_id)
  values (ws, old.author_id, v_title, v_content, old.kind, old.status, old.visibility,
          case when v_role = 'admin' then old.verification else 'unverified' end,
          old.source_message_id, 'correct:' || old.id::text, now(), old.id)
  returning * into item;

  update public.knowledge_items set status = 'superseded', updated_at = now() where id = old.id;

  insert into public.events (workspace_id, actor_id, entity, entity_id, action, data, source_message_id)
  values (ws, auth.uid(), 'knowledge_item', item.id, 'corrected',
          jsonb_build_object('previous_id', old.id, 'title_before', old.title, 'title_after', item.title),
          old.source_message_id);
  return jsonb_build_object('id', item.id, 'title', item.title, 'changed', true);
end $$;

-- ───────────────────────── RPC: review ─────────────────────────

-- publish | verify | unverify | approve_policy (admin) · archive (admin, or the author of a draft)
create or replace function public.review_knowledge(p_id uuid, p_action text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid := private.my_workspace_id();
  v_role text := private.my_role();
  k public.knowledge_items;
begin
  if ws is null then raise exception 'not_member' using errcode = '42501'; end if;
  if p_action not in ('publish', 'verify', 'unverify', 'approve_policy', 'archive') then
    raise exception 'invalid' using errcode = '22023';
  end if;

  select * into k from public.knowledge_items i where i.id = p_id and i.workspace_id = ws for update;
  if k.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if k.status not in ('draft', 'published') then raise exception 'stale_version' using errcode = '40001'; end if;

  if p_action = 'archive' then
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

-- ───────────────────────── grants ─────────────────────────

-- New functions are executable by PUBLIC by default: lock them down, then grant what is needed.
revoke all on function
  private.normalize_search(text),
  private.search_terms(text),
  public.search_knowledge(text, integer),
  public.knowledge_history(uuid),
  public.correct_knowledge(uuid, text, text),
  public.review_knowledge(uuid, text)
  from public, anon;

grant execute on function
  private.normalize_search(text),
  private.search_terms(text),
  public.search_knowledge(text, integer),
  public.knowledge_history(uuid),
  public.correct_knowledge(uuid, text, text),
  public.review_knowledge(uuid, text)
  to authenticated;
