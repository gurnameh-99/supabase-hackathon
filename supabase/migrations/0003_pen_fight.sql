-- Pen Fight: rooms, player stats (leaderboard), and turn RPCs.
-- Run in Supabase Dashboard → SQL Editor. Safe to re-run.
-- Also enable: Authentication → Providers → Anonymous sign-ins (players join as guests).

-- ───────────── Tables ─────────────
create table if not exists public.pen_players (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 20),
  wins int not null default 0,
  losses int not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.pen_rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique default upper(substr(md5(random()::text), 1, 5)),
  host_id uuid not null references auth.users (id) on delete cascade,
  host_name text not null,
  guest_id uuid references auth.users (id) on delete set null,
  guest_name text,
  status text not null default 'waiting' check (status in ('waiting', 'playing', 'finished')),
  turn uuid,                -- whose flick it is
  state jsonb,              -- { host: {x,y,a}, guest: {x,y,a} } ; null = starting positions
  winner_id uuid,
  shots int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists pen_rooms_updated_idx on public.pen_rooms (updated_at desc);

-- RLS: everyone can read; all writes go through the security-definer RPCs below.
alter table public.pen_players enable row level security;
alter table public.pen_rooms enable row level security;

drop policy if exists "pen_players readable" on public.pen_players;
create policy "pen_players readable" on public.pen_players for select using (true);
drop policy if exists "pen_rooms readable" on public.pen_rooms;
create policy "pen_rooms readable" on public.pen_rooms for select using (true);

grant select on public.pen_players, public.pen_rooms to anon, authenticated;

-- Realtime (lobby list, room state, leaderboard)
do $$
begin
  begin alter publication supabase_realtime add table public.pen_rooms; exception when duplicate_object then null; end;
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

create or replace function public.pen_create_room()
returns public.pen_rooms
language plpgsql security definer set search_path = ''
as $$
declare r public.pen_rooms; v_name text;
begin
  select name into v_name from public.pen_players where id = auth.uid();
  if v_name is null then raise exception 'set a name first'; end if;
  insert into public.pen_rooms (host_id, host_name) values (auth.uid(), v_name) returning * into r;
  return r;
end $$;

create or replace function public.pen_join_room(p_room uuid)
returns public.pen_rooms
language plpgsql security definer set search_path = ''
as $$
declare r public.pen_rooms; v_name text;
begin
  select name into v_name from public.pen_players where id = auth.uid();
  if v_name is null then raise exception 'set a name first'; end if;
  -- Atomic: only one guest can claim the seat
  update public.pen_rooms
     set guest_id = auth.uid(), guest_name = v_name, status = 'playing',
         turn = host_id, state = null, winner_id = null, shots = 0, updated_at = now()
   where id = p_room and status = 'waiting' and guest_id is null and host_id <> auth.uid()
  returning * into r;
  if r.id is null then raise exception 'room is not open'; end if;
  return r;
end $$;

-- Called by the shooter once pens stop moving. p_loser = the player whose pen fell off (or null).
create or replace function public.pen_end_turn(p_room uuid, p_state jsonb, p_loser uuid default null)
returns public.pen_rooms
language plpgsql security definer set search_path = ''
as $$
declare r public.pen_rooms; v_winner uuid;
begin
  select * into r from public.pen_rooms where id = p_room for update;
  if r.id is null or r.status <> 'playing' then raise exception 'not playing'; end if;
  if r.turn is distinct from auth.uid() then raise exception 'not your turn'; end if;

  if p_loser is not null then
    if p_loser not in (r.host_id, r.guest_id) then raise exception 'bad loser'; end if;
    v_winner := case when p_loser = r.host_id then r.guest_id else r.host_id end;
    update public.pen_rooms
       set status = 'finished', winner_id = v_winner, state = p_state, turn = null,
           shots = shots + 1, updated_at = now()
     where id = p_room returning * into r;
    update public.pen_players set wins = wins + 1, updated_at = now() where id = v_winner;
    update public.pen_players set losses = losses + 1, updated_at = now() where id = p_loser;
  else
    update public.pen_rooms
       set state = p_state, shots = shots + 1, updated_at = now(),
           turn = case when turn = host_id then guest_id else host_id end
     where id = p_room returning * into r;
  end if;
  return r;
end $$;

-- Either player starts a new round after a finish; the loser flicks first.
create or replace function public.pen_rematch(p_room uuid)
returns public.pen_rooms
language plpgsql security definer set search_path = ''
as $$
declare r public.pen_rooms;
begin
  update public.pen_rooms
     set status = 'playing', state = null, shots = 0, updated_at = now(),
         turn = case when winner_id = host_id then guest_id else host_id end, winner_id = null
   where id = p_room and status = 'finished' and auth.uid() in (host_id, guest_id)
  returning * into r;
  if r.id is null then raise exception 'cannot rematch'; end if;
  return r;
end $$;

-- Leaving: host leaving an empty room deletes it; leaving mid-game forfeits.
create or replace function public.pen_leave(p_room uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare r public.pen_rooms; v_winner uuid;
begin
  select * into r from public.pen_rooms where id = p_room for update;
  if r.id is null or auth.uid() not in (r.host_id, coalesce(r.guest_id, r.host_id)) then return; end if;
  if r.status = 'waiting' then
    delete from public.pen_rooms where id = p_room;
  elsif r.status = 'playing' then
    v_winner := case when auth.uid() = r.host_id then r.guest_id else r.host_id end;
    update public.pen_rooms set status = 'finished', winner_id = v_winner, turn = null, updated_at = now() where id = p_room;
    update public.pen_players set wins = wins + 1 where id = v_winner;
    update public.pen_players set losses = losses + 1 where id = auth.uid();
  end if;
end $$;

revoke execute on function public.pen_set_name(text), public.pen_create_room(), public.pen_join_room(uuid),
  public.pen_end_turn(uuid, jsonb, uuid), public.pen_rematch(uuid), public.pen_leave(uuid) from public, anon;
grant execute on function public.pen_set_name(text), public.pen_create_room(), public.pen_join_room(uuid),
  public.pen_end_turn(uuid, jsonb, uuid), public.pen_rematch(uuid), public.pen_leave(uuid) to authenticated;
