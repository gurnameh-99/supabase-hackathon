-- One-paste setup: 0001_init.sql + 0002_agent_registry.sql. Safe to re-run.

-- NOTE: tables created in the SQL Editor have RLS OFF by default; always enable it.
-- Run in Supabase Dashboard → SQL Editor (or `npx supabase db push` later).
-- Generic starter: a public profile per auth user, created automatically on sign-up.

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  avatar_url text,
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- New projects (since mid-2026) may not expose tables to the Data API without explicit grants.
-- Repeat these for every new table you create.
grant select on public.profiles to anon, authenticated;
grant update on public.profiles to authenticated;

drop policy if exists "Profiles are viewable by everyone" on public.profiles;
create policy "Profiles are viewable by everyone"
  on public.profiles for select using (true);

drop policy if exists "Users can update their own profile" on public.profiles;
create policy "Users can update their own profile"
  on public.profiles for update using ((select auth.uid()) = id);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'name', split_part(new.email, '@', 1), 'guest'));
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Realtime: add tables you want to stream, e.g.
-- alter publication supabase_realtime add table public.profiles;

-- Agent registry: every coding agent (any harness) logs here; Postgres detects
-- cross-worktree conflicts and "dreams" errors + fixes into shared learnings.
-- Run in Supabase Dashboard → SQL Editor after 0001_init.sql.

create extension if not exists pgcrypto;

-- array_to_string is only STABLE, but generated columns need IMMUTABLE
create or replace function public.paths_text(text[]) returns text
language sql immutable parallel safe set search_path = '' as $$ select array_to_string($1, ' ') $$;

-- ───────────────────────────── tables ─────────────────────────────

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  repo text,
  ingest_key text not null unique default encode(gen_random_bytes(16), 'hex'),
  created_at timestamptz not null default now()
);

-- A flow = how you want your engineering loop shaped, e.g. plan → code → test → review → merge.
create table if not exists public.flows (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  name text not null,
  description text,
  steps jsonb not null default '[]'::jsonb, -- [{ "id": "test", "label": "Tests green", "gate": "npm test" }]
  created_at timestamptz not null default now()
);

create table if not exists public.sessions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  harness text not null,             -- claude-code, codex, cursor, opencode, ...
  external_id text not null,         -- the harness' own session id
  ticket text,
  title text,
  branch text,
  worktree text,
  flow_id uuid references public.flows (id) on delete set null,
  current_step text,
  status text not null default 'running'
    check (status in ('running', 'waiting', 'blocked', 'review', 'done', 'failed')),
  pr_url text,
  pr_summary text,
  started_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (project_id, harness, external_id)
);

create table if not exists public.events (
  id bigint generated always as identity primary key,
  project_id uuid not null references public.projects (id) on delete cascade,
  session_id uuid not null references public.sessions (id) on delete cascade,
  kind text not null
    check (kind in ('start', 'prompt', 'tool', 'edit', 'command', 'test', 'migration', 'error', 'fix', 'pr', 'step', 'note', 'stop')),
  summary text not null,
  detail text,
  files text[] not null default '{}',  -- repo-relative paths, so worktrees line up
  ok boolean,                          -- for test/command: did it pass?
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  fts tsvector generated always as (
    to_tsvector('english', coalesce(summary, '') || ' ' || coalesce(detail, '') || ' ' || public.paths_text(files))
  ) stored
);
create index if not exists events_session_idx on public.events (session_id, created_at desc);
create index if not exists events_project_idx on public.events (project_id, created_at desc);
create index if not exists events_fts_idx on public.events using gin (fts);
create index if not exists events_files_idx on public.events using gin (files);

create table if not exists public.conflicts (
  id bigint generated always as identity primary key,
  project_id uuid not null references public.projects (id) on delete cascade,
  resource text not null,            -- a file path, or 'db:migrations'
  kind text not null check (kind in ('file', 'migration')),
  severity text not null check (severity in ('warn', 'critical')),
  session_a uuid not null references public.sessions (id) on delete cascade,
  session_b uuid not null references public.sessions (id) on delete cascade,
  event_id bigint references public.events (id) on delete set null,
  resolved boolean not null default false,
  created_at timestamptz not null default now(),
  unique (project_id, resource, session_a, session_b)
);

create table if not exists public.learnings (
  id bigint generated always as identity primary key,
  project_id uuid not null references public.projects (id) on delete cascade,
  source_session uuid references public.sessions (id) on delete set null,
  source_event bigint unique references public.events (id) on delete set null,
  title text not null,
  lesson text not null,
  files text[] not null default '{}',
  recalls int not null default 0,    -- how many times another agent pulled this in
  created_at timestamptz not null default now(),
  fts tsvector generated always as (
    to_tsvector('english', title || ' ' || lesson || ' ' || public.paths_text(files))
  ) stored
);
create index if not exists learnings_fts_idx on public.learnings using gin (fts);

-- ─────────────────── conflict radar (runs on every event) ───────────────────

create or replace function public.on_event_insert()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
declare
  f text;
  other record;
  is_migration boolean;
begin
  -- keep the session row fresh
  update public.sessions s set
    last_seen_at = new.created_at,
    current_step = case when new.kind = 'step' then coalesce(new.payload ->> 'step', s.current_step) else s.current_step end,
    status = case
      when new.kind = 'stop' then 'done'
      when new.kind = 'pr' then 'review'
      when new.kind = 'error' then 'blocked'
      when new.kind in ('fix', 'edit', 'tool', 'step', 'prompt') and s.status in ('blocked', 'waiting') then 'running'
      when new.kind in ('test', 'command') and new.ok and s.status = 'blocked' then 'running'
      else s.status end,
    pr_url = coalesce(new.payload ->> 'url', s.pr_url)
  where s.id = new.session_id;

  -- same file touched by another live session in the last 12h
  foreach f in array new.files loop
    for other in
      select distinct e.session_id
      from public.events e
      join public.sessions s on s.id = e.session_id
      where e.project_id = new.project_id
        and e.session_id <> new.session_id
        and f = any (e.files)
        and e.kind in ('edit', 'migration')
        and e.created_at > now() - interval '12 hours'
        and s.status not in ('done', 'failed')
    loop
      insert into public.conflicts (project_id, resource, kind, severity, session_a, session_b, event_id)
      values (new.project_id, f, 'file', 'warn', least(new.session_id, other.session_id), greatest(new.session_id, other.session_id), new.id)
      on conflict do nothing;
    end loop;
  end loop;

  -- two live sessions both writing DB migrations = ordering / schema drift risk
  is_migration := new.kind = 'migration'
    or exists (select 1 from unnest(new.files) p where p ~* '(^|/)(migrations|migrate)/');
  if is_migration then
    for other in
      select distinct e.session_id
      from public.events e
      join public.sessions s on s.id = e.session_id
      where e.project_id = new.project_id
        and e.session_id <> new.session_id
        and (e.kind = 'migration' or exists (select 1 from unnest(e.files) p where p ~* '(^|/)(migrations|migrate)/'))
        and e.created_at > now() - interval '12 hours'
        and s.status not in ('done', 'failed')
    loop
      insert into public.conflicts (project_id, resource, kind, severity, session_a, session_b, event_id)
      values (new.project_id, 'db:migrations', 'migration', 'critical', least(new.session_id, other.session_id), greatest(new.session_id, other.session_id), new.id)
      on conflict do nothing;
    end loop;
  end if;

  return new;
end;
$$;

drop trigger if exists events_after_insert on public.events;
create trigger events_after_insert
  after insert on public.events
  for each row execute function public.on_event_insert();

-- ─────────────────── dream state: errors + their fixes → learnings ───────────────────

create or replace function public.dream(p_project uuid default null)
returns int
language plpgsql
security definer set search_path = ''
as $$
declare
  n int;
begin
  insert into public.learnings (project_id, source_session, source_event, title, lesson, files)
  select
    err.project_id,
    err.session_id,
    err.id,
    left(err.summary, 140),
    case
      when fix.summary is not null then
        'Hit: ' || coalesce(err.detail, err.summary) || E'\nResolved by: ' || fix.summary
          || coalesce(E'\n' || fix.detail, '')
      else 'Hit (unresolved so far): ' || coalesce(err.detail, err.summary)
    end,
    err.files || coalesce(fix.files, '{}')
  from public.events err
  left join lateral (
    -- the first "it works now" signal after the error in the same session
    select e.summary, e.detail, e.files
    from public.events e
    where e.session_id = err.session_id
      and e.id > err.id
      and (e.kind = 'fix' or (e.kind in ('test', 'command') and e.ok))
    order by e.id
    limit 1
  ) fix on true
  where err.kind = 'error'
    and (p_project is null or err.project_id = p_project)
    and not exists (select 1 from public.learnings l where l.source_event = err.id)
  on conflict (source_event) do nothing;

  get diagnostics n = row_count;

  -- upgrade "unresolved" lessons once a fix shows up
  update public.learnings l set
    lesson = 'Hit: ' || coalesce(err.detail, err.summary) || E'\nResolved by: ' || fix.summary
  from public.events err
  join lateral (
    select e.summary from public.events e
    where e.session_id = err.session_id and e.id > err.id
      and (e.kind = 'fix' or (e.kind in ('test', 'command') and e.ok))
    order by e.id limit 1
  ) fix on true
  where l.source_event = err.id and l.lesson like 'Hit (unresolved%';

  return n;
end;
$$;

-- recall: what have *other* agents learned about this? (called by harness hooks before work)
create or replace function public.recall(p_project uuid, p_query text, p_exclude_session uuid default null, p_limit int default 5)
returns table (id bigint, title text, lesson text, files text[], rank real)
language sql
security definer set search_path = ''
as $$
  with q as (
    -- OR the words together so a natural-language prompt still matches
    select to_tsquery('english', string_agg(quote_literal(w) || ':*', ' | ')) as tsq
    from (select distinct lower(w) as w
          from regexp_split_to_table(p_query, '[^A-Za-z0-9_]+') w
          where length(w) > 3 limit 24) words
  ), hits as (
    select l.id, l.title, l.lesson, l.files, ts_rank(l.fts, q.tsq) as rank
    from public.learnings l, q
    where l.project_id = p_project
      and q.tsq is not null
      and l.fts @@ q.tsq
      and (p_exclude_session is null or l.source_session is distinct from p_exclude_session)
    order by rank desc
    limit p_limit
  ), bump as (
    update public.learnings l set recalls = l.recalls + 1 from hits where l.id = hits.id
  )
  select * from hits;
$$;

-- Schedule dreaming every 5 minutes with Supabase Cron (enable "pg_cron" under Database → Extensions).
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'agent-dream';
    perform cron.schedule('agent-dream', '*/5 * * * *', 'select public.dream()');
  else
    raise notice 'pg_cron not enabled: enable it under Database → Extensions, then re-run this block to schedule dreaming';
  end if;
end $$;

-- ───────────────────────────── access ─────────────────────────────
-- Hackathon mode: the dashboard reads everything with the publishable key; all writes go through
-- Next.js API routes using the secret key. Add auth-scoped policies before exposing this publicly.

alter table public.projects enable row level security;
alter table public.flows enable row level security;
alter table public.sessions enable row level security;
alter table public.events enable row level security;
alter table public.conflicts enable row level security;
alter table public.learnings enable row level security;

grant select on public.flows, public.sessions, public.events, public.conflicts, public.learnings to anon, authenticated;
-- projects: everything except the ingest key (column grants, since a table grant would expose it)
revoke select on public.projects from anon, authenticated;
grant select (id, name, repo, created_at) on public.projects to anon, authenticated;
grant all on public.projects, public.flows, public.sessions, public.events, public.conflicts, public.learnings to service_role;
revoke execute on function public.dream(uuid), public.recall(uuid, text, uuid, int) from public, anon, authenticated;
grant execute on function public.dream(uuid), public.recall(uuid, text, uuid, int) to service_role;

do $$
declare t text;
begin
  foreach t in array array['projects', 'flows', 'sessions', 'events', 'conflicts', 'learnings'] loop
    execute format('drop policy if exists "read all" on public.%I', t);
    execute format('create policy "read all" on public.%I for select using (true)', t);
  end loop;
end $$;

-- Realtime: stream the live tables to the dashboard
do $$
declare t text;
begin
  foreach t in array array['sessions', 'events', 'conflicts', 'learnings'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- Seed a project + default flow so the dashboard has something to show
insert into public.projects (name, repo)
select 'acme-shop', 'github.com/acme/shop'
where not exists (select 1 from public.projects);

insert into public.flows (project_id, name, description, steps)
select p.id, 'Ship a ticket', 'Default loop for every agent',
  '[{"id":"plan","label":"Plan"},{"id":"code","label":"Code"},{"id":"migrate","label":"Migrate DB","gate":"one agent at a time"},{"id":"test","label":"Tests green","gate":"npm test"},{"id":"review","label":"AI review"},{"id":"merge","label":"Merge"}]'::jsonb
from public.projects p
where not exists (select 1 from public.flows);
