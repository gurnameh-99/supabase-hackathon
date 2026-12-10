-- Pen Fight: players (Elo leaderboard), matchmaking queue, matches, and turn RPCs.
-- Run in Supabase Dashboard → SQL Editor. Safe to re-run.
-- Also enable: Authentication → Providers → Anonymous sign-ins (players join as guests).

-- ───────────── Clean up the old room-based version (if it was ever run) ─────────────
drop function if exists public.pen_create_room();
drop function if exists public.pen_join_room(uuid);
drop function if exists public.pen_rematch(uuid);
drop function if exists public.pen_leave(uuid);
drop function if exists public.pen_end_turn(uuid, jsonb, uuid);
drop table if exists public.pen_rooms;

-- ───────────── Tables ─────────────
create table if not exists public.pen_players (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 20),
  wins int not null default 0,
  losses int not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.pen_players add column if not exists rating int not null default 1000;
alter table public.pen_players add column if not exists bot_wins int not null default 0;
alter table public.pen_players add column if not exists bot_losses int not null default 0;

create table if not exists public.pen_queue (
  user_id uuid primary key references auth.users (id) on delete cascade,
  queued_at timestamptz not null default now()
);

create table if not exists public.pen_matches (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references auth.users (id) on delete cascade,
  host_name text not null,
  host_rating int not null,
  guest_id uuid not null references auth.users (id) on delete cascade,
  guest_name text not null,
  guest_rating int not null,
  status text not null default 'playing' check (status in ('playing', 'finished')),
  turn uuid,                 -- whose flick it is
  state jsonb,               -- { host: {p,q}, guest: {p,q}, fell } ; null = starting positions
  winner_id uuid,
  rating_delta int,          -- Elo points the winner gained
  shots int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists pen_matches_players_idx on public.pen_matches (host_id, guest_id, status);

-- RLS: everyone can read players/matches; the queue is private; all writes go through RPCs.
alter table public.pen_players enable row level security;
alter table public.pen_queue enable row level security;
alter table public.pen_matches enable row level security;

drop policy if exists "pen_players readable" on public.pen_players;
create policy "pen_players readable" on public.pen_players for select using (true);
drop policy if exists "pen_matches readable" on public.pen_matches;
create policy "pen_matches readable" on public.pen_matches for select using (true);

grant select on public.pen_players, public.pen_matches to anon, authenticated;

-- Realtime: match updates (turns) and the leaderboard
do $$
begin
  begin alter publication supabase_realtime add table public.pen_matches; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.pen_players; exception when duplicate_object then null; end;
end $$;

-- ───────────── RPCs ─────────────
create or replace function public.pen_set_name(p_name text)
returns public.pen_players
language plpgsql security definer set search_path = ''
as $$
declare r public.pen_players;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  insert into public.pen_players (id, name) values (auth.uid(), left(trim(p_name), 20))
  on conflict (id) do update set name = excluded.name, updated_at = now()
  returning * into r;
  return r;
end $$;

-- Matchmaking, chess.com style. Call every ~2s while searching (it doubles as a heartbeat).
-- Returns your match once you have one, otherwise null.
create or replace function public.pen_find_match()
returns public.pen_matches
language plpgsql security definer set search_path = ''
as $$
declare me public.pen_players; opp public.pen_players; q public.pen_queue; m public.pen_matches;
begin
  select * into me from public.pen_players where id = auth.uid();
  if me.id is null then raise exception 'set a name first'; end if;

  -- Already matched (the other player paired us)?
  select * into m from public.pen_matches
   where status = 'playing' and auth.uid() in (host_id, guest_id) and updated_at > now() - interval '15 minutes'
   order by created_at desc limit 1;
  if m.id is not null then
    delete from public.pen_queue where user_id = auth.uid();
    return m;
  end if;

  -- Grab the longest-waiting live opponent; SKIP LOCKED so two searchers never take the same one
  select * into q from public.pen_queue
   where user_id <> auth.uid() and queued_at > now() - interval '8 seconds'
   order by queued_at limit 1
   for update skip locked;

  if q.user_id is null then
    insert into public.pen_queue (user_id) values (auth.uid())
    on conflict (user_id) do update set queued_at = now();
    return null;
  end if;

  select * into opp from public.pen_players where id = q.user_id;
  delete from public.pen_queue where user_id in (q.user_id, auth.uid());
  insert into public.pen_matches (host_id, host_name, host_rating, guest_id, guest_name, guest_rating, turn)
  values (opp.id, opp.name, opp.rating, me.id, me.name, me.rating,
          case when random() < 0.5 then opp.id else me.id end)
  returning * into m;
  return m;
end $$;

create or replace function public.pen_cancel_search()
returns void
language sql security definer set search_path = ''
as $$ delete from public.pen_queue where user_id = auth.uid(); $$;

-- Elo settlement shared by end_turn and forfeit
create or replace function public.pen_settle(p_match uuid, p_winner uuid, p_loser uuid)
returns public.pen_matches
language plpgsql security definer set search_path = ''
as $$
declare rw int; rl int; delta int; m public.pen_matches;
begin
  select rating into rw from public.pen_players where id = p_winner;
  select rating into rl from public.pen_players where id = p_loser;
  delta := greatest(1, round(32 * (1 - 1 / (1 + power(10, (rl - rw) / 400.0)))));
  update public.pen_players set wins = wins + 1, rating = rating + delta, updated_at = now() where id = p_winner;
  update public.pen_players set losses = losses + 1, rating = greatest(100, rating - delta), updated_at = now() where id = p_loser;
  update public.pen_matches
     set status = 'finished', winner_id = p_winner, rating_delta = delta, turn = null, updated_at = now()
   where id = p_match returning * into m;
  return m;
end $$;
revoke execute on function public.pen_settle(uuid, uuid, uuid) from public, anon, authenticated;

-- Called by the shooter once the pens stop. p_loser = the player whose pen fell off (or null).
create or replace function public.pen_end_turn(p_match uuid, p_state jsonb, p_loser uuid default null)
returns public.pen_matches
language plpgsql security definer set search_path = ''
as $$
declare m public.pen_matches;
begin
  select * into m from public.pen_matches where id = p_match for update;
  if m.id is null or m.status <> 'playing' then raise exception 'match is over'; end if;
  if m.turn is distinct from auth.uid() then raise exception 'not your turn'; end if;

  update public.pen_matches set state = p_state, shots = shots + 1, updated_at = now(),
         turn = case when turn = host_id then guest_id else host_id end
   where id = p_match returning * into m;

  if p_loser is not null then
    if p_loser not in (m.host_id, m.guest_id) then raise exception 'bad loser'; end if;
    m := public.pen_settle(p_match, case when p_loser = m.host_id then m.guest_id else m.host_id end, p_loser);
  end if;
  return m;
end $$;

create or replace function public.pen_forfeit(p_match uuid)
returns public.pen_matches
language plpgsql security definer set search_path = ''
as $$
declare m public.pen_matches;
begin
  select * into m from public.pen_matches where id = p_match for update;
  if m.id is null or m.status <> 'playing' or auth.uid() not in (m.host_id, m.guest_id) then return m; end if;
  return public.pen_settle(p_match, case when auth.uid() = m.host_id then m.guest_id else m.host_id end, auth.uid());
end $$;

-- Games against the computer count separately (they don't move your rating)
create or replace function public.pen_record_bot(p_won boolean)
returns void
language sql security definer set search_path = ''
as $$
  update public.pen_players
     set bot_wins = bot_wins + case when p_won then 1 else 0 end,
         bot_losses = bot_losses + case when p_won then 0 else 1 end,
         updated_at = now()
   where id = auth.uid();
$$;

revoke execute on function public.pen_set_name(text), public.pen_find_match(), public.pen_cancel_search(),
  public.pen_end_turn(uuid, jsonb, uuid), public.pen_forfeit(uuid), public.pen_record_bot(boolean) from public, anon;
grant execute on function public.pen_set_name(text), public.pen_find_match(), public.pen_cancel_search(),
  public.pen_end_turn(uuid, jsonb, uuid), public.pen_forfeit(uuid), public.pen_record_bot(boolean) to authenticated;
