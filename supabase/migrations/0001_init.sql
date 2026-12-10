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
