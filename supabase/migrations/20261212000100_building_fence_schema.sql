-- Game 02: Building a Fence (Slitherlink) Schema, Security, Rooms Isolation & Multiplayer/Solo RPCs
-- Strictly preserves Mix & Match data, accounts, and existing game functions.

alter table ngame_private.rooms
  add column if not exists game_type text not null default 'mix_match';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'rooms_game_type_check'
      and conrelid = 'ngame_private.rooms'::regclass
  ) then
    alter table ngame_private.rooms
      add constraint rooms_game_type_check check (game_type in ('mix_match', 'building_fence'));
  end if;
end $$;

create index if not exists rooms_game_type_expires_idx
  on ngame_private.rooms (game_type, expires_at);

-- 1. Verified Puzzles (private canonical solutions)
create table if not exists ngame_private.fence_puzzles (
  id text primary key,
  difficulty text not null check (difficulty in ('beginner', 'intermediate', 'challenge')),
  rows integer not null check (rows between 4 and 15),
  cols integer not null check (cols between 4 and 15),
  clues jsonb not null,
  solution_h text not null,
  solution_v text not null,
  version integer not null default 1,
  verified boolean not null default true,
  created_at timestamptz not null default clock_timestamp()
);

-- 2. Authenticated Solo Completions
create table if not exists ngame_private.fence_solo_completions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  puzzle_id text not null references ngame_private.fence_puzzles(id) on delete cascade,
  difficulty text not null check (difficulty in ('beginner', 'intermediate', 'challenge')),
  elapsed_seconds integer not null check (elapsed_seconds >= 0),
  hints_used integer not null default 0 check (hints_used >= 0),
  incorrect_attempts integer not null default 0 check (incorrect_attempts >= 0),
  completed boolean not null default true,
  assisted boolean not null default false,
  created_at timestamptz not null default clock_timestamp()
);

create index if not exists fence_solo_user_diff_idx
  on ngame_private.fence_solo_completions (user_id, difficulty, completed, created_at desc);

-- 3. Multiplayer Matches
create table if not exists ngame_private.fence_matches (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references ngame_private.rooms(id) on delete cascade,
  host_id uuid not null references auth.users(id),
  puzzle_id text not null references ngame_private.fence_puzzles(id),
  difficulty text not null check (difficulty in ('beginner', 'intermediate', 'challenge')),
  phase text not null default 'countdown' check (phase in ('countdown', 'playing', 'ended')),
  end_reason text,
  winner_id uuid references auth.users(id),
  countdown_until timestamptz not null,
  started_at timestamptz not null,
  ended_at timestamptz,
  hints_unlocked boolean not null default false,
  hints_remaining integer not null default 5 check (hints_remaining between 0 and 5),
  hint_cycle integer not null default 1 check (hint_cycle >= 1),
  total_hints_used integer not null default 0 check (total_hints_used >= 0),
  hint_cooldown_until timestamptz,
  created_at timestamptz not null default clock_timestamp()
);

create unique index if not exists fence_matches_one_live_per_room_idx
  on ngame_private.fence_matches (room_id)
  where (phase <> 'ended');

create index if not exists fence_matches_phase_created_idx
  on ngame_private.fence_matches (phase, created_at);

-- 4. Private Player States per Match (boards are strictly private until match ends / post-match review)
create table if not exists ngame_private.fence_match_players (
  match_id uuid not null references ngame_private.fence_matches(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'solving' check (status in ('solving', 'finished', 'surrendered', 'left')),
  finish_rank integer,
  elapsed_seconds integer,
  finished_at timestamptz,
  incorrect_attempts integer not null default 0 check (incorrect_attempts >= 0),
  last_attempt_at timestamptz,
  board_h text not null,
  board_v text not null,
  last_seen timestamptz not null default clock_timestamp(),
  active_session_id text,
  joined_at timestamptz not null default clock_timestamp(),
  primary key (match_id, user_id)
);

create index if not exists fence_match_players_status_idx
  on ngame_private.fence_match_players (match_id, status, finish_rank);

-- 5. Unanimous Hint Voting
create table if not exists ngame_private.fence_hint_votes (
  match_id uuid not null references ngame_private.fence_matches(id) on delete cascade,
  cycle integer not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp(),
  primary key (match_id, cycle, user_id)
);

-- 6. Shared Hint Reveals
create table if not exists ngame_private.fence_hint_reveals (
  id bigserial primary key,
  match_id uuid not null references ngame_private.fence_matches(id) on delete cascade,
  cycle integer not null,
  seq integer not null,
  used_by uuid not null references auth.users(id),
  kind text not null check (kind in ('h', 'v')),
  r integer not null,
  c integer not null,
  should_be_line boolean not null,
  explanation text not null,
  created_at timestamptz not null default clock_timestamp(),
  unique (match_id, kind, r, c)
);

create index if not exists fence_hint_reveals_match_seq_idx
  on ngame_private.fence_hint_reveals (match_id, id desc);

-- 7. Live Public Activity Log per Fence Match
create table if not exists ngame_private.fence_activity (
  id bigserial primary key,
  match_id uuid not null references ngame_private.fence_matches(id) on delete cascade,
  kind text not null,
  actor_id uuid,
  actor_name text,
  message text not null,
  created_at timestamptz not null default clock_timestamp()
);

create index if not exists fence_activity_match_id_idx
  on ngame_private.fence_activity (match_id, id desc);

-- Lock down all new tables behind RLS with zero direct client table access
alter table ngame_private.fence_puzzles enable row level security;
alter table ngame_private.fence_solo_completions enable row level security;
alter table ngame_private.fence_matches enable row level security;
alter table ngame_private.fence_match_players enable row level security;
alter table ngame_private.fence_hint_votes enable row level security;
alter table ngame_private.fence_hint_reveals enable row level security;
alter table ngame_private.fence_activity enable row level security;

revoke all on table
  ngame_private.fence_puzzles,
  ngame_private.fence_solo_completions,
  ngame_private.fence_matches,
  ngame_private.fence_match_players,
  ngame_private.fence_hint_votes,
  ngame_private.fence_hint_reveals,
  ngame_private.fence_activity
from anon, authenticated, public;

-- Helper: log Fence activity cleanly
create or replace function ngame_private.log_fence_activity(
  p_match_id uuid,
  p_kind text,
  p_actor_id uuid,
  p_message text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uname text;
begin
  if p_actor_id is not null then
    select n.username into uname from ngame_private.player_names n where n.user_id = p_actor_id;
  end if;
  insert into ngame_private.fence_activity (match_id, kind, actor_id, actor_name, message)
  values (p_match_id, p_kind, p_actor_id, uname, p_message);
end $$;

-- Helper: emit completion notifications for Building a Fence match
create or replace function ngame_private.emit_fence_match_notifications(p_match_id uuid, p_end_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  game ngame_private.fence_matches;
  room_code text;
  winner_name text;
  seat_row record;
begin
  select * into game from ngame_private.fence_matches m where m.id = p_match_id;
  if not found then return; end if;
  select r.code into room_code from ngame_private.rooms r where r.id = game.room_id;
  if game.winner_id is not null then
    select n.username into winner_name from ngame_private.player_names n where n.user_id = game.winner_id;
  end if;

  for seat_row in
    select fp.user_id, fp.status, fp.finish_rank, fp.elapsed_seconds, coalesce(pp.notif_matches, true) as wants_notif
    from ngame_private.fence_match_players fp
    left join ngame_private.player_profiles pp on pp.user_id = fp.user_id
    where fp.match_id = game.id
  loop
    if seat_row.wants_notif then
      insert into ngame_private.notifications(user_id, type, title, body, link_view, meta)
      values (
        seat_row.user_id,
        'match_result',
        case
          when p_end_reason = 'abandoned' then 'Building a Fence ended — Abandoned'
          when p_end_reason = 'ended_early' then 'Building a Fence ended early'
          when p_end_reason = 'admin_ended' then 'Building a Fence ended by moderation'
          when game.winner_id = seat_row.user_id then '1st Place in Building a Fence!'
          when winner_name is not null then 'Building a Fence finished — ' || winner_name || ' won'
          else 'Building a Fence finished'
        end,
        'Room ' || coalesce(room_code, 'Private') || ' · ' || initcap(game.difficulty) ||
        case when seat_row.finish_rank is not null then ' · Rank #' || seat_row.finish_rank || ' (' || coalesce(seat_row.elapsed_seconds, 0) || 's)' else ' · Did Not Finish' end,
        'profile',
        jsonb_build_object(
          'game_type', 'building_fence',
          'match_id', game.id,
          'room_id', game.room_id,
          'room_code', room_code,
          'end_reason', p_end_reason,
          'finish_rank', seat_row.finish_rank,
          'winner', winner_name
        )
      );
    end if;
  end loop;
end $$;

-- Helper: recalculate unanimous hint state + end condition for a locked fence match
create or replace function ngame_private.recalculate_fence_match(p_match_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  game ngame_private.fence_matches;
  instant timestamptz := clock_timestamp();
  solving_count integer;
  active_nonleft_count integer;
  vote_count integer;
  new_host uuid;
begin
  select * into game from ngame_private.fence_matches m where m.id = p_match_id for update;
  if not found or game.phase = 'ended' then return; end if;

  -- Promote countdown -> playing cleanly
  if game.phase = 'countdown' and instant >= game.countdown_until then
    update ngame_private.fence_matches set phase = 'playing' where id = game.id;
    game.phase := 'playing';
  end if;

  -- Expire 2-minute hint cooldown into a fresh locked 5-hint cycle
  if game.hint_cooldown_until is not null and instant >= game.hint_cooldown_until then
    delete from ngame_private.fence_hint_votes where match_id = game.id;
    update ngame_private.fence_matches
    set
      hint_cycle = game.hint_cycle + 1,
      hints_unlocked = false,
      hints_remaining = 5,
      hint_cooldown_until = null
    where id = game.id
    returning * into game;
    perform ngame_private.log_fence_activity(game.id, 'hint_cycle_reset', null, 'Hint cooldown finished. Hints reset (5/5 locked) — unanimous agreement needed.');
  end if;

  -- Expire seats whose last_seen > 60s and handle host transfer
  with expired as (
    update ngame_private.fence_match_players fp
    set status = 'left'
    where fp.match_id = game.id
      and fp.status = 'solving'
      and fp.last_seen <= instant - interval '60 seconds'
    returning fp.user_id
  )
  delete from ngame_private.fence_hint_votes hv
  where hv.match_id = game.id
    and hv.user_id in (select user_id from expired);

  -- Clean up votes from any non-solving player (finished / surrendered / left)
  delete from ngame_private.fence_hint_votes hv
  where hv.match_id = game.id
    and hv.cycle = game.hint_cycle
    and not exists (
      select 1 from ngame_private.fence_match_players fp
      where fp.match_id = game.id and fp.user_id = hv.user_id and fp.status = 'solving'
    );

  -- Transfer host if current host left the match
  if not exists (
    select 1 from ngame_private.fence_match_players fp
    where fp.match_id = game.id and fp.user_id = game.host_id and fp.status <> 'left'
  ) then
    select fp.user_id into new_host
    from ngame_private.fence_match_players fp
    where fp.match_id = game.id and fp.status <> 'left'
    order by fp.joined_at, fp.user_id
    limit 1;
    if new_host is not null then
      update ngame_private.fence_matches set host_id = new_host where id = game.id;
      update ngame_private.rooms set host_id = new_host where id = game.room_id;
      perform ngame_private.log_fence_activity(game.id, 'host_changed', new_host, 'Host privileges transferred.');
    end if;
  end if;

  select count(*) into solving_count
  from ngame_private.fence_match_players fp
  where fp.match_id = game.id and fp.status = 'solving';

  -- End match if nobody is left solving OR match exceeded 4 hours
  if solving_count = 0 or instant >= game.created_at + interval '4 hours' then
    select count(*) into active_nonleft_count
    from ngame_private.fence_match_players fp
    where fp.match_id = game.id and fp.status in ('finished', 'surrendered');

    update ngame_private.fence_matches
    set
      phase = 'ended',
      ended_at = instant,
      end_reason = case
        when instant >= game.created_at + interval '4 hours' then 'ended_early'
        when exists (select 1 from ngame_private.fence_match_players fp where fp.match_id = game.id and fp.status = 'finished') then 'completed'
        when active_nonleft_count > 0 then 'completed'
        else 'abandoned'
      end
    where id = game.id
    returning * into game;

    perform ngame_private.emit_fence_match_notifications(game.id, game.end_reason);
    return;
  end if;

  -- Check if remaining active voters now satisfy unanimous approval
  if not game.hints_unlocked and game.hint_cooldown_until is null then
    select count(*) into vote_count
    from ngame_private.fence_hint_votes hv
    where hv.match_id = game.id and hv.cycle = game.hint_cycle;

    if vote_count >= solving_count and solving_count > 0 then
      update ngame_private.fence_matches set hints_unlocked = true where id = game.id;
      perform ngame_private.log_fence_activity(game.id, 'hints_unlocked', null, 'All players agreed. Hints unlocked.');
    end if;
  end if;
end $$;

-- Update Room Creation / Joining / Listing / Leaving / Inspection for Game-Type Awareness

create or replace function ngame_private.create_game_room(p_game_type text default 'mix_match')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  created ngame_private.rooms;
  tries integer := 0;
  attempt_count integer;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_game_type not in ('mix_match', 'building_fence') then
    raise exception 'Unsupported game type';
  end if;
  perform ngame_private.sweep_due_matches(5);
  insert into ngame_private.create_limits(user_id, window_started, attempts) values (actor, now(), 1)
  on conflict (user_id) do update set
    attempts = case when ngame_private.create_limits.window_started <= now() - interval '1 hour' then 1 else ngame_private.create_limits.attempts + 1 end,
    window_started = case when ngame_private.create_limits.window_started <= now() - interval '1 hour' then now() else ngame_private.create_limits.window_started end
  returning attempts into attempt_count;
  if attempt_count > 5 then return jsonb_build_object('error', 'unavailable'); end if;
  loop
    begin
      insert into ngame_private.rooms(host_id, game_type) values (actor, p_game_type) returning * into created;
      exit;
    exception when unique_violation then
      tries := tries + 1;
      if tries >= 5 then raise exception 'Room creation temporarily unavailable'; end if;
    end;
  end loop;
  insert into ngame_private.room_members(room_id, user_id) values (created.id, actor);
  return jsonb_build_object('id', created.id, 'code', created.code, 'host_id', created.host_id, 'is_host', true, 'game_type', created.game_type);
end $$;

drop function if exists public.create_game_room();
create or replace function public.create_game_room()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) or not exists (select 1 from ngame_private.player_names where user_id = auth.uid()) then
    raise exception 'Username required' using errcode = '42501';
  end if;
  return ngame_private.create_game_room('mix_match');
end $$;

create or replace function public.create_fence_room()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) or not exists (select 1 from ngame_private.player_names where user_id = auth.uid()) then
    raise exception 'Username required' using errcode = '42501';
  end if;
  return ngame_private.create_game_room('building_fence');
end $$;

drop function if exists ngame_private.join_game_room(text);
create or replace function ngame_private.join_game_room(room_code text, expected_game_type text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  found_room ngame_private.rooms;
  member_count integer;
  attempt_count integer;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  perform ngame_private.sweep_due_matches(5);
  insert into ngame_private.join_limits(user_id, window_started, attempts) values (actor, now(), 1)
  on conflict (user_id) do update set
    attempts = case when ngame_private.join_limits.window_started <= now() - interval '1 minute' then 1 else ngame_private.join_limits.attempts + 1 end,
    window_started = case when ngame_private.join_limits.window_started <= now() - interval '1 minute' then now() else ngame_private.join_limits.window_started end
  returning attempts into attempt_count;
  if attempt_count > 10 then return jsonb_build_object('error', 'unavailable'); end if;
  select * into found_room from ngame_private.rooms where code = upper(trim(room_code)) and expires_at > now() for update;
  if not found then return jsonb_build_object('error', 'unavailable'); end if;
  if expected_game_type is not null and found_room.game_type <> expected_game_type then
    return jsonb_build_object('error', 'wrong_game', 'actual_game_type', found_room.game_type);
  end if;
  select count(*) into member_count from ngame_private.room_members where room_id = found_room.id;
  if member_count >= 12 and not exists (select 1 from ngame_private.room_members where room_id = found_room.id and user_id = actor) then
    return jsonb_build_object('error', 'unavailable');
  end if;
  insert into ngame_private.room_members(room_id, user_id, last_seen) values (found_room.id, actor, clock_timestamp())
  on conflict (room_id, user_id) do update set last_seen = clock_timestamp();
  return jsonb_build_object('id', found_room.id, 'code', found_room.code, 'host_id', found_room.host_id, 'is_host', found_room.host_id = actor, 'game_type', found_room.game_type);
end $$;

drop function if exists public.join_game_room(text);
create or replace function public.join_game_room(room_code text, expected_game_type text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) or not exists (select 1 from ngame_private.player_names where user_id = auth.uid()) then
    raise exception 'Username required' using errcode = '42501';
  end if;
  return ngame_private.join_game_room(room_code, expected_game_type);
end $$;

create or replace function ngame_private.get_game_room(room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  result jsonb;
  instant timestamptz := clock_timestamp();
  member_last_seen timestamptz;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Room unavailable' using errcode = '42501';
  end if;
  select m.last_seen into member_last_seen
  from ngame_private.room_members m
  where m.room_id = get_game_room.room_id and m.user_id = actor;
  if not found then
    raise exception 'Room unavailable' using errcode = '42501';
  end if;
  if member_last_seen is null or member_last_seen <= instant - interval '10 seconds' then
    update ngame_private.room_members m set last_seen = instant where m.room_id = get_game_room.room_id and m.user_id = actor;
  end if;
  select jsonb_build_object(
    'id', r.id,
    'code', r.code,
    'game_type', r.game_type,
    'host_id', r.host_id,
    'host_username', hn.username,
    'is_host', r.host_id = actor,
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
        'username', n.username,
        'is_host', m.user_id = r.host_id,
        'is_you', m.user_id = actor,
        'is_online', m.last_seen > instant - interval '60 seconds',
        'status', case
          when m.last_seen > instant - interval '35 seconds' then 'online'
          when m.last_seen > instant - interval '60 seconds' then 'reconnecting'
          else 'offline'
        end
      ) order by m.joined_at, m.user_id)
      from ngame_private.room_members m
      join ngame_private.player_names n on n.user_id = m.user_id
      where m.room_id = r.id
    ), '[]'::jsonb)
  )
  into result
  from ngame_private.rooms r
  join ngame_private.player_names hn on hn.user_id = r.host_id
  where r.id = get_game_room.room_id and r.expires_at > instant;
  if result is null then raise exception 'Room unavailable'; end if;
  return result;
end $$;

create or replace function public.get_my_rooms()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare actor uuid := auth.uid(); instant timestamptz := clock_timestamp();
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'room_id', r.id,
      'code', r.code,
      'game_type', r.game_type,
      'is_host', r.host_id = actor,
      'host_username', hn.username,
      'member_count', (select count(*)::integer from ngame_private.room_members rm2 where rm2.room_id = r.id),
      'match_phase', case
        when r.game_type = 'building_fence' then coalesce((select fm.phase from ngame_private.fence_matches fm where fm.room_id = r.id and fm.phase <> 'ended' limit 1), 'waiting')
        else coalesce((select m.phase from ngame_private.matches m where m.room_id = r.id and m.phase <> 'ended' limit 1), 'waiting')
      end,
      'expires_at', r.expires_at
    ) order by rm.joined_at desc)
    from ngame_private.room_members rm
    join ngame_private.rooms r on r.id = rm.room_id and r.expires_at > instant
    join ngame_private.player_names hn on hn.user_id = r.host_id
    where rm.user_id = actor
  ), '[]'::jsonb);
end $$;

create or replace function ngame_private.get_room_match(room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  room ngame_private.rooms;
  game ngame_private.matches;
  fgame ngame_private.fence_matches;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean,false) or not exists
    (select 1 from ngame_private.room_members m where m.room_id=get_room_match.room_id and m.user_id=actor) then
    raise exception 'Forbidden' using errcode='42501';
  end if;
  select * into room from ngame_private.rooms r where r.id = get_room_match.room_id;
  if not found then
    return jsonb_build_object('state','waiting');
  end if;

  if room.game_type = 'building_fence' then
    select * into fgame from ngame_private.fence_matches fm where fm.room_id = room.id and fm.phase <> 'ended';
    if not found then
      return jsonb_build_object('state', 'waiting', 'game_type', 'building_fence');
    end if;
    if not exists (
      select 1 from ngame_private.fence_match_players fp
      where fp.match_id = fgame.id and fp.user_id = actor and fp.status <> 'left'
    ) then
      return jsonb_build_object('state', 'late_joiner', 'game_type', 'building_fence');
    end if;
    return jsonb_build_object('state', 'playing', 'match_id', fgame.id, 'is_host', fgame.host_id = actor, 'game_type', 'building_fence');
  end if;

  select * into game from ngame_private.matches m where m.room_id=get_room_match.room_id and m.phase<>'ended';
  if not found then return jsonb_build_object('state','waiting', 'game_type', 'mix_match'); end if;
  if not exists (select 1 from ngame_private.match_seats s where s.match_id=game.id and s.user_id=actor and s.active) then
    return jsonb_build_object('state','late_joiner', 'game_type', 'mix_match');
  end if;
  return jsonb_build_object('state','playing','match_id',game.id,'is_host',game.host_id=actor, 'game_type', 'mix_match');
end $$;

create or replace function public.get_room_match(room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  room ngame_private.rooms;
  game ngame_private.matches;
  fgame ngame_private.fence_matches;
  round_row ngame_private.match_rounds;
  instant timestamptz := clock_timestamp();
begin
  perform ngame_private.require_local_match_tester();
  if not exists (select 1 from ngame_private.room_members m where m.room_id = get_room_match.room_id and m.user_id = auth.uid()) then
    raise exception 'Unavailable' using errcode = '42501';
  end if;
  select * into room from ngame_private.rooms r where r.id = get_room_match.room_id;
  if found and room.game_type = 'building_fence' then
    select * into fgame from ngame_private.fence_matches fm where fm.room_id = room.id and fm.phase <> 'ended';
    if found then
      if (fgame.phase = 'countdown' and fgame.countdown_until <= instant)
         or (fgame.hint_cooldown_until is not null and fgame.hint_cooldown_until <= instant)
         or exists (select 1 from ngame_private.fence_match_players fp where fp.match_id = fgame.id and fp.status = 'solving' and fp.last_seen <= instant - interval '60 seconds')
         or instant >= fgame.created_at + interval '4 hours' then
        perform ngame_private.recalculate_fence_match(fgame.id);
      end if;
    end if;
    return ngame_private.get_room_match(room_id);
  end if;

  select * into game from ngame_private.matches m where m.room_id = get_room_match.room_id and m.phase <> 'ended';
  if found then
    select * into round_row from ngame_private.match_rounds r where r.match_id = game.id;
    if instant >= game.created_at + interval '2 hours'
       or exists (select 1 from ngame_private.match_seats s where s.match_id = game.id and s.active and s.last_seen <= instant - interval '60 seconds')
       or not exists (select 1 from ngame_private.match_seats s where s.match_id = game.id and s.last_seen > instant - interval '5 minutes')
       or (round_row.phase = 'playing' and round_row.unsolved_deadline is not null and round_row.unsolved_deadline <= instant) then
      perform ngame_private.sweep_match(game.id);
    end if;
  end if;
  return ngame_private.get_room_match(room_id);
end $$;

create or replace function public.leave_game_room(room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  room ngame_private.rooms;
  live_match ngame_private.matches;
  live_fence ngame_private.fence_matches;
  new_host uuid;
  instant timestamptz := clock_timestamp();
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  select * into room from ngame_private.rooms r where r.id = leave_game_room.room_id for update;
  if not found then return jsonb_build_object('left', true); end if;

  select * into live_match from ngame_private.matches m where m.room_id = room.id and m.phase <> 'ended' for update;
  if found then
    update ngame_private.match_seats set active = false where match_id = live_match.id and user_id = actor;
    delete from ngame_private.answer_queue where match_id = live_match.id and user_id = actor;
  end if;

  select * into live_fence from ngame_private.fence_matches fm where fm.room_id = room.id and fm.phase <> 'ended' for update;
  if found then
    update ngame_private.fence_match_players set status = 'left' where match_id = live_fence.id and user_id = actor and status = 'solving';
    delete from ngame_private.fence_hint_votes where match_id = live_fence.id and user_id = actor;
    perform ngame_private.log_fence_activity(live_fence.id, 'player_left', actor, 'left the room.');
  end if;

  delete from ngame_private.room_members m where m.room_id = room.id and m.user_id = actor;

  select m.user_id into new_host from ngame_private.room_members m where m.room_id = room.id order by m.joined_at, m.user_id limit 1;
  if new_host is null then
    update ngame_private.rooms set expires_at = instant where id = room.id;
    if live_match.id is not null then
      update ngame_private.matches set phase = 'ended', end_reason = 'abandoned', ended_at = instant where id = live_match.id;
    end if;
    if live_fence.id is not null then
      update ngame_private.fence_matches set phase = 'ended', end_reason = 'abandoned', ended_at = instant where id = live_fence.id;
    end if;
  else
    if room.host_id = actor then
      update ngame_private.rooms set host_id = new_host where id = room.id;
    end if;
    if live_match.id is not null then
      perform ngame_private.sweep_match(live_match.id);
    end if;
    if live_fence.id is not null then
      perform ngame_private.recalculate_fence_match(live_fence.id);
    end if;
  end if;
  return jsonb_build_object('left', true);
end $$;

-- Guard Mix & Match start_game_match from starting on a building_fence room
create or replace function ngame_private.start_game_match(room_id uuid, settings jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  room ngame_private.rooms;
  match_id uuid;
  total integer;
  min_filled integer;
  instant timestamptz := clock_timestamp();
  wc integer; lvl integer; sc integer; sd integer; ad integer; lang text;
  pmode text; pint integer; overlap_flag boolean; unsolved integer;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  perform ngame_private.sweep_due_matches(5);
  select * into room from ngame_private.rooms r where r.id = start_game_match.room_id and r.expires_at > instant for update;
  instant := clock_timestamp();
  if not found or room.game_type <> 'mix_match' or room.host_id <> actor or not exists (
    select 1 from ngame_private.room_members m
    join ngame_private.player_names n on n.user_id = m.user_id
    where m.room_id = room.id and m.user_id = actor and m.last_seen > instant - interval '60 seconds'
  ) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  if settings is null or jsonb_typeof(settings) <> 'object' then raise exception 'Invalid settings'; end if;
  begin
    wc := coalesce((settings->>'word_count')::integer, 10);
    lvl := coalesce((settings->>'level')::integer, 2);
    sc := coalesce((settings->>'screen_count')::integer, 5);
    sd := coalesce((settings->>'screen_seconds')::integer, 2);
    ad := coalesce((settings->>'answer_seconds')::integer, 15);
    lang := coalesce(settings->>'language', 'en');
    pmode := coalesce(settings->>'progression_mode', 'auto');
    pint := coalesce((settings->>'progression_interval')::integer, 7);
    overlap_flag := coalesce((settings->>'overlap_enabled')::boolean, false);
    unsolved := coalesce((settings->>'unsolved_seconds')::integer, 180);
  exception when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'Invalid settings';
  end;

  if wc not between 1 and 50
     or lvl not between 1 and 10
     or sc not between 2 and 10
     or sd not between 1 and 10
     or ad not between 5 and 30
     or lang not in ('en', 'es', 'hi', 'ko')
     or pmode not in ('auto', 'manual')
     or pint not between 1 and 50
     or (unsolved <> 0 and unsolved not between 30 and 600) then
    raise exception 'Invalid settings';
  end if;

  select count(*) into total
  from ngame_private.room_members m
  join ngame_private.player_names n on n.user_id = m.user_id
  where m.room_id = room.id and m.last_seen > instant - interval '60 seconds';
  if total < 2 then raise exception 'At least two connected players are required'; end if;

  if not exists (
    select 1 from ngame_private.word_assets w
    where w.language = lang and w.level = lvl and not w.disabled
  ) then
    raise exception 'No words available for selected language and level';
  end if;

  if not overlap_flag then
    select coalesce(min(ngame_private.mask_filled_count(w.mask)), 0) into min_filled
    from ngame_private.word_assets w
    where w.language = lang and w.level = lvl and not w.disabled;
    if min_filled < sc then
      raise exception 'Fragment count exceeds available filled cells for this level without overlap';
    end if;
  end if;

  if pmode = 'manual' then
    select count(*) into total from ngame_private.word_assets w where w.language = lang and w.level = lvl and not w.disabled;
  else
    select count(*) into total from ngame_private.word_assets w where w.language = lang and w.level >= lvl and not w.disabled;
  end if;
  if total < wc + 1 then raise exception 'Not enough reviewed words are available for these settings'; end if;

  insert into ngame_private.matches(
    room_id, host_id, word_count, start_level, current_level, screen_count,
    screen_seconds, answer_seconds, language, countdown_until,
    progression_mode, progression_interval, overlap_enabled, unsolved_seconds
  )
  values (
    room.id, actor, wc, lvl, lvl, sc,
    sd, ad, lang, instant + interval '3 seconds',
    pmode, pint, overlap_flag, unsolved
  )
  returning id into match_id;

  insert into ngame_private.match_seats(match_id, user_id)
  select match_id, m.user_id
  from ngame_private.room_members m
  join ngame_private.player_names n on n.user_id = m.user_id
  where m.room_id = room.id and m.last_seen > instant - interval '60 seconds'
  order by m.user_id;

  perform ngame_private.prepare_match_word(match_id, false);
  return jsonb_build_object(
    'match_id', match_id,
    'countdown_until', (select countdown_until from ngame_private.matches where id = match_id)
  );
end $$;

-- ==================== BUILDING A FENCE SOLO RPCs ====================

create or replace function public.get_fence_solo_stats()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare actor uuid := auth.uid();
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    return jsonb_build_object(
      'solved_ids', '[]'::jsonb,
      'by_difficulty', jsonb_build_object(
        'beginner', jsonb_build_object('solved', 0, 'total', 60, 'best_seconds', null, 'unassisted_solved', 0),
        'intermediate', jsonb_build_object('solved', 0, 'total', 50, 'best_seconds', null, 'unassisted_solved', 0),
        'challenge', jsonb_build_object('solved', 0, 'total', 40, 'best_seconds', null, 'unassisted_solved', 0)
      )
    );
  end if;

  return jsonb_build_object(
    'solved_ids', coalesce((
      select jsonb_agg(distinct fsc.puzzle_id)
      from ngame_private.fence_solo_completions fsc
      where fsc.user_id = actor and fsc.completed
    ), '[]'::jsonb),
    'by_difficulty', jsonb_build_object(
      'beginner', (
        select jsonb_build_object(
          'solved', count(distinct fsc.puzzle_id) filter (where fsc.completed),
          'total', 60,
          'best_seconds', min(fsc.elapsed_seconds) filter (where fsc.completed),
          'unassisted_solved', count(distinct fsc.puzzle_id) filter (where fsc.completed and not fsc.assisted)
        ) from ngame_private.fence_solo_completions fsc where fsc.user_id = actor and fsc.difficulty = 'beginner'
      ),
      'intermediate', (
        select jsonb_build_object(
          'solved', count(distinct fsc.puzzle_id) filter (where fsc.completed),
          'total', 50,
          'best_seconds', min(fsc.elapsed_seconds) filter (where fsc.completed),
          'unassisted_solved', count(distinct fsc.puzzle_id) filter (where fsc.completed and not fsc.assisted)
        ) from ngame_private.fence_solo_completions fsc where fsc.user_id = actor and fsc.difficulty = 'intermediate'
      ),
      'challenge', (
        select jsonb_build_object(
          'solved', count(distinct fsc.puzzle_id) filter (where fsc.completed),
          'total', 40,
          'best_seconds', min(fsc.elapsed_seconds) filter (where fsc.completed),
          'unassisted_solved', count(distinct fsc.puzzle_id) filter (where fsc.completed and not fsc.assisted)
        ) from ngame_private.fence_solo_completions fsc where fsc.user_id = actor and fsc.difficulty = 'challenge'
      )
    )
  );
end $$;

create or replace function public.record_fence_solo_completion(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  puz ngame_private.fence_puzzles;
  v_puzzle_id text;
  v_elapsed integer;
  v_hints integer;
  v_incorrect integer;
  v_completed boolean;
  v_bh text;
  v_bv text;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  v_puzzle_id := payload->>'puzzle_id';
  v_elapsed := greatest(0, coalesce((payload->>'elapsed_seconds')::integer, 0));
  v_hints := greatest(0, coalesce((payload->>'hints_used')::integer, 0));
  v_incorrect := greatest(0, coalesce((payload->>'incorrect_attempts')::integer, 0));
  v_completed := coalesce((payload->>'completed')::boolean, false);
  v_bh := translate(coalesce(payload->>'board_h', ''), 'xX', '00');
  v_bv := translate(coalesce(payload->>'board_v', ''), 'xX', '00');

  select * into puz from ngame_private.fence_puzzles fp where fp.id = v_puzzle_id;
  if not found then
    raise exception 'Puzzle not found';
  end if;

  if v_completed and (v_bh <> puz.solution_h or v_bv <> puz.solution_v) then
    raise exception 'Invalid solution proof';
  end if;

  insert into ngame_private.fence_solo_completions (
    user_id, puzzle_id, difficulty, elapsed_seconds, hints_used, incorrect_attempts, completed, assisted
  )
  values (
    actor, puz.id, puz.difficulty, v_elapsed, v_hints, v_incorrect, v_completed, v_hints > 0
  );

  return jsonb_build_object('ok', true);
end $$;

-- ==================== BUILDING A FENCE MULTIPLAYER RPCs ====================

create or replace function public.start_fence_match(room_id uuid, settings jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  room ngame_private.rooms;
  puz ngame_private.fence_puzzles;
  v_diff text;
  v_puzzle_id text;
  total integer;
  blank_h text;
  blank_v text;
  new_match_id uuid;
  instant timestamptz := clock_timestamp();
begin
  perform ngame_private.require_local_match_tester();
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  select * into room from ngame_private.rooms r where r.id = start_fence_match.room_id and r.expires_at > instant for update;
  if not found or room.game_type <> 'building_fence' or room.host_id <> actor or not exists (
    select 1 from ngame_private.room_members m
    join ngame_private.player_names n on n.user_id = m.user_id
    where m.room_id = room.id and m.user_id = actor and m.last_seen > instant - interval '60 seconds'
  ) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  if exists (select 1 from ngame_private.fence_matches fm where fm.room_id = room.id and fm.phase <> 'ended') then
    raise exception 'A match is already active in this room';
  end if;

  select count(*) into total
  from ngame_private.room_members m
  join ngame_private.player_names n on n.user_id = m.user_id
  where m.room_id = room.id and m.last_seen > instant - interval '60 seconds';
  if total < 2 then
    raise exception 'At least two connected players are required';
  end if;

  v_diff := coalesce(settings->>'difficulty', 'beginner');
  if v_diff not in ('beginner', 'intermediate', 'challenge') then
    raise exception 'Invalid difficulty';
  end if;
  v_puzzle_id := nullif(trim(coalesce(settings->>'puzzle_id', '')), '');

  if v_puzzle_id is not null then
    select * into puz from ngame_private.fence_puzzles fp where fp.id = v_puzzle_id and fp.difficulty = v_diff and fp.verified;
    if not found then
      raise exception 'Requested puzzle unavailable for difficulty';
    end if;
  else
    -- Pick a verified puzzle not played recently in this room first
    select * into puz
    from ngame_private.fence_puzzles fp
    where fp.difficulty = v_diff and fp.verified
    order by (
      case when exists (
        select 1 from ngame_private.fence_matches fm where fm.room_id = room.id and fm.puzzle_id = fp.id
      ) then 1 else 0 end
    ), random()
    limit 1;
    if not found then raise exception 'No verified puzzles available'; end if;
  end if;

  blank_h := repeat('0', (puz.rows + 1) * puz.cols);
  blank_v := repeat('0', puz.rows * (puz.cols + 1));

  insert into ngame_private.fence_matches (
    room_id, host_id, puzzle_id, difficulty, phase, countdown_until, started_at
  )
  values (
    room.id, actor, puz.id, puz.difficulty, 'countdown',
    instant + interval '3 seconds',
    instant + interval '3 seconds'
  )
  returning id into new_match_id;

  insert into ngame_private.fence_match_players (match_id, user_id, board_h, board_v, last_seen)
  select new_match_id, m.user_id, blank_h, blank_v, instant
  from ngame_private.room_members m
  join ngame_private.player_names n on n.user_id = m.user_id
  where m.room_id = room.id and m.last_seen > instant - interval '60 seconds'
  order by m.joined_at, m.user_id;

  perform ngame_private.log_fence_activity(new_match_id, 'match_started', actor, 'started a Building a Fence match (' || initcap(puz.difficulty) || ' ' || puz.rows || 'x' || puz.cols || ').');

  return jsonb_build_object(
    'match_id', new_match_id,
    'countdown_until', (select countdown_until from ngame_private.fence_matches where id = new_match_id),
    'started_at', (select started_at from ngame_private.fence_matches where id = new_match_id)
  );
end $$;

create or replace function public.transfer_fence_seat(match_id uuid, p_session_id text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  game ngame_private.fence_matches;
begin
  perform ngame_private.require_local_match_tester();
  select * into game from ngame_private.fence_matches fm where fm.id = transfer_fence_seat.match_id;
  if not found or not exists (
    select 1 from ngame_private.fence_match_players fp
    where fp.match_id = game.id and fp.user_id = actor and fp.status <> 'left'
  ) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  update ngame_private.fence_match_players
  set active_session_id = p_session_id, last_seen = clock_timestamp()
  where fence_match_players.match_id = game.id and fence_match_players.user_id = actor;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.get_fence_match(match_id uuid, p_session_id text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  game ngame_private.fence_matches;
  puz ngame_private.fence_puzzles;
  my_row ngame_private.fence_match_players;
  instant timestamptz := clock_timestamp();
  solving_count integer;
  vote_count integer;
  my_voted boolean;
begin
  perform ngame_private.require_local_match_tester();
  select * into game from ngame_private.fence_matches fm where fm.id = get_fence_match.match_id;
  if not found then raise exception 'Match not found'; end if;

  if not exists (
    select 1 from ngame_private.fence_match_players fp
    where fp.match_id = game.id and fp.user_id = actor and fp.status <> 'left'
  ) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  -- Perform bounded maintenance transitions only when due
  if game.phase <> 'ended' and (
    (game.phase = 'countdown' and instant >= game.countdown_until)
    or (game.hint_cooldown_until is not null and instant >= game.hint_cooldown_until)
    or exists (select 1 from ngame_private.fence_match_players fp where fp.match_id = game.id and fp.status = 'solving' and fp.last_seen <= instant - interval '60 seconds')
    or instant >= game.created_at + interval '4 hours'
  ) then
    perform ngame_private.recalculate_fence_match(game.id);
    select * into game from ngame_private.fence_matches fm where fm.id = get_fence_match.match_id;
  end if;

  select * into my_row from ngame_private.fence_match_players fp where fp.match_id = game.id and fp.user_id = actor;
  if p_session_id is not null then
    if my_row.active_session_id is null then
      update ngame_private.fence_match_players
      set active_session_id = p_session_id, last_seen = instant
      where fence_match_players.match_id = game.id and fence_match_players.user_id = actor;
    elsif my_row.active_session_id <> p_session_id then
      return jsonb_build_object('seat_in_use', true, 'match_id', game.id);
    end if;
  end if;

  if my_row.last_seen is null or my_row.last_seen <= instant - interval '8 seconds' then
    update ngame_private.fence_match_players set last_seen = instant where fence_match_players.match_id = game.id and fence_match_players.user_id = actor;
    update ngame_private.room_members set last_seen = instant where room_id = game.room_id and user_id = actor;
  end if;

  select * into puz from ngame_private.fence_puzzles fp where fp.id = game.puzzle_id;

  select count(*) into solving_count
  from ngame_private.fence_match_players fp
  where fp.match_id = game.id and fp.status = 'solving';

  select count(*) into vote_count
  from ngame_private.fence_hint_votes hv
  where hv.match_id = game.id and hv.cycle = game.hint_cycle;

  select exists (
    select 1 from ngame_private.fence_hint_votes hv
    where hv.match_id = game.id and hv.cycle = game.hint_cycle and hv.user_id = actor
  ) into my_voted;

  return jsonb_build_object(
    'match_id', game.id,
    'room_id', game.room_id,
    'phase', game.phase,
    'end_reason', game.end_reason,
    'is_host', game.host_id = actor,
    'winner_id', game.winner_id,
    'difficulty', game.difficulty,
    'server_now', instant,
    'countdown_until', game.countdown_until,
    'started_at', game.started_at,
    'ended_at', game.ended_at,
    'puzzle', jsonb_build_object(
      'id', puz.id,
      'difficulty', puz.difficulty,
      'rows', puz.rows,
      'cols', puz.cols,
      'clues', puz.clues,
      'version', puz.version
    ),
    'my_state', jsonb_build_object(
      'status', my_row.status,
      'finish_rank', my_row.finish_rank,
      'elapsed_seconds', my_row.elapsed_seconds,
      'incorrect_attempts', my_row.incorrect_attempts,
      'board_h', my_row.board_h,
      'board_v', my_row.board_v,
      'my_voted', my_voted
    ),
    'hints', jsonb_build_object(
      'cycle', game.hint_cycle,
      'unlocked', game.hints_unlocked,
      'remaining', game.hints_remaining,
      'total_used', game.total_hints_used,
      'cooldown_until', game.hint_cooldown_until,
      'votes_count', vote_count,
      'eligible_voters', solving_count,
      'reveals', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', hr.id,
          'cycle', hr.cycle,
          'seq', hr.seq,
          'used_by', pn.username,
          'kind', hr.kind,
          'r', hr.r,
          'c', hr.c,
          'should_be_line', hr.should_be_line,
          'explanation', hr.explanation,
          'created_at', hr.created_at
        ) order by hr.id asc)
        from ngame_private.fence_hint_reveals hr
        join ngame_private.player_names pn on pn.user_id = hr.used_by
        where hr.match_id = game.id
      ), '[]'::jsonb)
    ),
    'players', coalesce((
      select jsonb_agg(jsonb_build_object(
        'username', pn.username,
        'is_you', fp.user_id = actor,
        'is_host', fp.user_id = game.host_id,
        'is_winner', game.winner_id = fp.user_id,
        'status', fp.status,
        'finish_rank', fp.finish_rank,
        'elapsed_seconds', fp.elapsed_seconds,
        'incorrect_attempts', fp.incorrect_attempts,
        'voted_hint', exists (
          select 1 from ngame_private.fence_hint_votes hv
          where hv.match_id = game.id and hv.cycle = game.hint_cycle and hv.user_id = fp.user_id
        ),
        'is_online', fp.last_seen > instant - interval '60 seconds'
      ) order by coalesce(fp.finish_rank, 999), fp.joined_at, fp.user_id)
      from ngame_private.fence_match_players fp
      join ngame_private.player_names pn on pn.user_id = fp.user_id
      where fp.match_id = game.id
    ), '[]'::jsonb),
    'activity', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', fa.id,
        'kind', fa.kind,
        'actor_name', fa.actor_name,
        'message', fa.message,
        'created_at', fa.created_at
      ) order by fa.id desc)
      from (select * from ngame_private.fence_activity where fence_activity.match_id = game.id order by id desc limit 40) fa
    ), '[]'::jsonb),
    -- Strictly withhold canonical solution until the entire match has ended!
    'solution', case
      when game.phase = 'ended' then jsonb_build_object('h', puz.solution_h, 'v', puz.solution_v)
      else null
    end
  );
end $$;

create or replace function public.save_fence_board(match_id uuid, board_h text, board_v text, p_session_id text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  game ngame_private.fence_matches;
  puz ngame_private.fence_puzzles;
  my_row ngame_private.fence_match_players;
  instant timestamptz := clock_timestamp();
begin
  perform ngame_private.require_local_match_tester();
  select * into game from ngame_private.fence_matches fm where fm.id = save_fence_board.match_id;
  if not found or game.phase = 'ended' then return jsonb_build_object('saved', false); end if;

  select * into my_row from ngame_private.fence_match_players fp
  where fp.match_id = game.id and fp.user_id = actor and fp.status = 'solving';
  if not found then return jsonb_build_object('saved', false); end if;
  if p_session_id is not null and my_row.active_session_id is not null and my_row.active_session_id <> p_session_id then
    return jsonb_build_object('seat_in_use', true);
  end if;

  select * into puz from ngame_private.fence_puzzles fp where fp.id = game.puzzle_id;
  if length(board_h) <> (puz.rows + 1) * puz.cols or length(board_v) <> puz.rows * (puz.cols + 1)
     or board_h !~ '^[01x]+$' or board_v !~ '^[01x]+$' then
    raise exception 'Invalid board payload';
  end if;

  update ngame_private.fence_match_players
  set board_h = save_fence_board.board_h,
      board_v = save_fence_board.board_v,
      last_seen = instant
  where fence_match_players.match_id = game.id and fence_match_players.user_id = actor;

  return jsonb_build_object('saved', true);
end $$;

create or replace function public.submit_fence_finish(match_id uuid, board_h text, board_v text, p_session_id text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  game ngame_private.fence_matches;
  puz ngame_private.fence_puzzles;
  my_row ngame_private.fence_match_players;
  instant timestamptz := clock_timestamp();
  norm_h text;
  norm_v text;
  assigned_rank integer;
  elapsed_s integer;
begin
  perform ngame_private.require_local_match_tester();
  -- Atomic match row lock prevents simultaneous 1st-place race conditions
  select * into game from ngame_private.fence_matches fm where fm.id = submit_fence_finish.match_id for update;
  if not found then raise exception 'Match not found'; end if;

  if game.phase = 'countdown' and instant >= game.countdown_until then
    update ngame_private.fence_matches set phase = 'playing' where id = game.id;
    game.phase := 'playing';
  end if;
  if game.phase <> 'playing' then
    raise exception 'Match is not accepting submissions right now';
  end if;

  select * into my_row from ngame_private.fence_match_players fp
  where fp.match_id = game.id and fp.user_id = actor for update;
  if not found or my_row.status <> 'solving' then
    raise exception 'You cannot submit in this match state';
  end if;
  if p_session_id is not null and my_row.active_session_id is not null and my_row.active_session_id <> p_session_id then
    return jsonb_build_object('seat_in_use', true);
  end if;

  -- Anti-spam rate limit (min 1.5s between Finish submissions)
  if my_row.last_attempt_at is not null and my_row.last_attempt_at > instant - interval '1500 milliseconds' then
    return jsonb_build_object('accepted', false, 'rate_limited', true, 'message', 'Please wait a moment before submitting again.');
  end if;

  select * into puz from ngame_private.fence_puzzles fp where fp.id = game.puzzle_id;
  if length(board_h) <> (puz.rows + 1) * puz.cols or length(board_v) <> puz.rows * (puz.cols + 1)
     or board_h !~ '^[01x]+$' or board_v !~ '^[01x]+$' then
    raise exception 'Invalid board state';
  end if;

  norm_h := translate(board_h, 'xX', '00');
  norm_v := translate(board_v, 'xX', '00');

  update ngame_private.fence_match_players
  set board_h = submit_fence_finish.board_h,
      board_v = submit_fence_finish.board_v,
      last_seen = instant,
      last_attempt_at = instant
  where fence_match_players.match_id = game.id and fence_match_players.user_id = actor;

  -- Every puzzle in fence_puzzles is proven unique, so exact match against canonical solution
  -- proves clue, loop continuity, and non-branching rules simultaneously without exposing answers!
  if norm_h = puz.solution_h and norm_v = puz.solution_v then
    select coalesce(max(fp.finish_rank), 0) + 1 into assigned_rank
    from ngame_private.fence_match_players fp
    where fp.match_id = game.id and fp.finish_rank is not null;

    elapsed_s := greatest(0, floor(extract(epoch from (instant - game.started_at)))::integer);

    update ngame_private.fence_match_players
    set status = 'finished',
        finish_rank = assigned_rank,
        elapsed_seconds = elapsed_s,
        finished_at = instant
    where fence_match_players.match_id = game.id and fence_match_players.user_id = actor;

    if assigned_rank = 1 and game.winner_id is null then
      update ngame_private.fence_matches set winner_id = actor where id = game.id;
    end if;

    delete from ngame_private.fence_hint_votes where fence_hint_votes.match_id = game.id and fence_hint_votes.user_id = actor;

    perform ngame_private.log_fence_activity(
      game.id,
      'player_finished',
      actor,
      'finished in ' || assigned_rank ||
      case
        when assigned_rank = 1 then 'st'
        when assigned_rank = 2 then 'nd'
        when assigned_rank = 3 then 'rd'
        else 'th'
      end || ' place!'
    );

    perform ngame_private.recalculate_fence_match(game.id);

    return jsonb_build_object(
      'accepted', true,
      'finish_rank', assigned_rank,
      'elapsed_seconds', elapsed_s
    );
  else
    update ngame_private.fence_match_players
    set incorrect_attempts = incorrect_attempts + 1
    where fence_match_players.match_id = game.id and fence_match_players.user_id = actor;

    perform ngame_private.log_fence_activity(game.id, 'incorrect_submit', actor, 'submitted an incorrect fence.');

    return jsonb_build_object(
      'accepted', false,
      'incorrect_attempts', my_row.incorrect_attempts + 1,
      'message', 'Not quite right. Check your fence and try again.'
    );
  end if;
end $$;

create or replace function public.surrender_fence_match(match_id uuid, p_session_id text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  game ngame_private.fence_matches;
  my_row ngame_private.fence_match_players;
begin
  perform ngame_private.require_local_match_tester();
  select * into game from ngame_private.fence_matches fm where fm.id = surrender_fence_match.match_id for update;
  if not found or game.phase = 'ended' then return jsonb_build_object('ok', true); end if;

  select * into my_row from ngame_private.fence_match_players fp
  where fp.match_id = game.id and fp.user_id = actor for update;
  if not found or my_row.status <> 'solving' then
    return jsonb_build_object('ok', false);
  end if;
  if p_session_id is not null and my_row.active_session_id is not null and my_row.active_session_id <> p_session_id then
    return jsonb_build_object('seat_in_use', true);
  end if;

  update ngame_private.fence_match_players
  set status = 'surrendered', last_seen = clock_timestamp()
  where fence_match_players.match_id = game.id and fence_match_players.user_id = actor;

  delete from ngame_private.fence_hint_votes where fence_hint_votes.match_id = game.id and fence_hint_votes.user_id = actor;
  perform ngame_private.log_fence_activity(game.id, 'player_surrendered', actor, 'surrendered (Did Not Finish).');
  perform ngame_private.recalculate_fence_match(game.id);

  return jsonb_build_object('ok', true);
end $$;

create or replace function public.vote_fence_hint(match_id uuid, approve boolean default true, p_session_id text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  game ngame_private.fence_matches;
  my_row ngame_private.fence_match_players;
  instant timestamptz := clock_timestamp();
begin
  perform ngame_private.require_local_match_tester();
  select * into game from ngame_private.fence_matches fm where fm.id = vote_fence_hint.match_id for update;
  if not found or game.phase <> 'playing' then
    raise exception 'Voting is only active during gameplay';
  end if;

  -- Check if cooldown expired before voting
  perform ngame_private.recalculate_fence_match(game.id);
  select * into game from ngame_private.fence_matches fm where fm.id = vote_fence_hint.match_id;
  if game.phase <> 'playing' then raise exception 'Match ended'; end if;

  select * into my_row from ngame_private.fence_match_players fp
  where fp.match_id = game.id and fp.user_id = actor for update;
  if not found or my_row.status <> 'solving' then
    raise exception 'Only actively solving players can vote for hints';
  end if;
  if p_session_id is not null and my_row.active_session_id is not null and my_row.active_session_id <> p_session_id then
    return jsonb_build_object('seat_in_use', true);
  end if;

  if game.hint_cooldown_until is not null and instant < game.hint_cooldown_until then
    raise exception 'Hints are in cooldown';
  end if;
  if game.hints_unlocked then
    return jsonb_build_object('unlocked', true);
  end if;

  update ngame_private.fence_match_players set last_seen = instant where fence_match_players.match_id = game.id and fence_match_players.user_id = actor;

  if approve then
    insert into ngame_private.fence_hint_votes(match_id, cycle, user_id)
    values (game.id, game.hint_cycle, actor)
    on conflict do nothing;
    if found then
      perform ngame_private.log_fence_activity(game.id, 'hint_vote', actor, 'agreed to enable hints.');
    end if;
  else
    delete from ngame_private.fence_hint_votes
    where fence_hint_votes.match_id = game.id and fence_hint_votes.cycle = game.hint_cycle and fence_hint_votes.user_id = actor;
    if found then
      perform ngame_private.log_fence_activity(game.id, 'hint_vote_withdrawn', actor, 'withdrew their hint vote.');
    end if;
  end if;

  perform ngame_private.recalculate_fence_match(game.id);
  select * into game from ngame_private.fence_matches fm where fm.id = vote_fence_hint.match_id;
  return jsonb_build_object('unlocked', game.hints_unlocked, 'cycle', game.hint_cycle);
end $$;

create or replace function public.use_fence_hint(match_id uuid, p_session_id text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  game ngame_private.fence_matches;
  puz ngame_private.fence_puzzles;
  my_row ngame_private.fence_match_players;
  instant timestamptz := clock_timestamp();
  cand record;
  next_seq integer;
  new_rem integer;
  expl text;
begin
  perform ngame_private.require_local_match_tester();
  select * into game from ngame_private.fence_matches fm where fm.id = use_fence_hint.match_id for update;
  if not found or game.phase <> 'playing' then
    raise exception 'Match is not active';
  end if;

  perform ngame_private.recalculate_fence_match(game.id);
  select * into game from ngame_private.fence_matches fm where fm.id = use_fence_hint.match_id;

  select * into my_row from ngame_private.fence_match_players fp
  where fp.match_id = game.id and fp.user_id = actor for update;
  if not found or my_row.status <> 'solving' then
    raise exception 'Only actively solving players can request shared hints';
  end if;
  if p_session_id is not null and my_row.active_session_id is not null and my_row.active_session_id <> p_session_id then
    return jsonb_build_object('seat_in_use', true);
  end if;

  if game.hint_cooldown_until is not null and instant < game.hint_cooldown_until then
    raise exception 'Hints are in cooldown';
  end if;
  if not game.hints_unlocked then
    raise exception 'All active players must agree before using hints';
  end if;
  if game.hints_remaining <= 0 then
    raise exception 'No hints remaining in this cycle';
  end if;

  select * into puz from ngame_private.fence_puzzles fp where fp.id = game.puzzle_id;

  -- Select ONE unrevealed edge from private solution, prioritizing edges adjacent to clue numbers
  with candidates as (
    select
      'h'::text as kind,
      (idx - 1) / puz.cols as r,
      (idx - 1) % puz.cols as c,
      (substr(puz.solution_h, idx, 1) = '1') as should_be_line
    from generate_series(1, length(puz.solution_h)) as idx
    union all
    select
      'v'::text as kind,
      (idx - 1) / (puz.cols + 1) as r,
      (idx - 1) % (puz.cols + 1) as c,
      (substr(puz.solution_v, idx, 1) = '1') as should_be_line
    from generate_series(1, length(puz.solution_v)) as idx
  ),
  annotated as (
    select
      edge_row.kind,
      edge_row.r,
      edge_row.c,
      edge_row.should_be_line,
      case
        when edge_row.kind = 'h' and edge_row.r > 0 and jsonb_typeof((puz.clues->(edge_row.r - 1))->edge_row.c) = 'number'
          then jsonb_build_object('cr', edge_row.r, 'cc', edge_row.c + 1, 'clue', ((puz.clues->(edge_row.r - 1))->edge_row.c)::text::int)
        when edge_row.kind = 'h' and edge_row.r < puz.rows and jsonb_typeof((puz.clues->edge_row.r)->edge_row.c) = 'number'
          then jsonb_build_object('cr', edge_row.r + 1, 'cc', edge_row.c + 1, 'clue', ((puz.clues->edge_row.r)->edge_row.c)::text::int)
        when edge_row.kind = 'v' and edge_row.c > 0 and jsonb_typeof((puz.clues->edge_row.r)->(edge_row.c - 1)) = 'number'
          then jsonb_build_object('cr', edge_row.r + 1, 'cc', edge_row.c, 'clue', ((puz.clues->edge_row.r)->(edge_row.c - 1))::text::int)
        when edge_row.kind = 'v' and edge_row.c < puz.cols and jsonb_typeof((puz.clues->edge_row.r)->edge_row.c) = 'number'
          then jsonb_build_object('cr', edge_row.r + 1, 'cc', edge_row.c + 1, 'clue', ((puz.clues->edge_row.r)->edge_row.c)::text::int)
        else null::jsonb
      end as adj
    from candidates edge_row
    where not exists (
      select 1 from ngame_private.fence_hint_reveals hr
      where hr.match_id = game.id and hr.kind = edge_row.kind and hr.r = edge_row.r and hr.c = edge_row.c
    )
  )
  select * into cand
  from annotated
  order by
    case when adj is not null then 0 else 1 end,
    case when (adj->>'clue') in ('0', '3') then 0 else 1 end,
    case when should_be_line then 0 else 1 end,
    md5(game.id::text || ':' || kind || ':' || r::text || ':' || c::text)
  limit 1;

  if not found then
    raise exception 'All puzzle edges have already been revealed by hints';
  end if;

  if cand.adj is not null and (cand.adj->>'clue')::int = 0 then
    expl := 'Cell at Row ' || (cand.adj->>'cr') || ', Col ' || (cand.adj->>'cc') || ' is 0, so a fence line does not belong on this edge.';
  elsif cand.adj is not null and (cand.adj->>'clue')::int = 3 and cand.should_be_line then
    expl := 'Cell at Row ' || (cand.adj->>'cr') || ', Col ' || (cand.adj->>'cc') || ' shows 3 — a fence line belongs on this highlighted edge.';
  elsif cand.should_be_line then
    expl := 'A fence line belongs on this highlighted edge' ||
      case when cand.adj is not null then ' (adjacent to clue ' || (cand.adj->>'clue') || ' at Row ' || (cand.adj->>'cr') || ', Col ' || (cand.adj->>'cc') || ').' else '.' end;
  else
    expl := 'A fence line does not belong on this highlighted edge' ||
      case when cand.adj is not null then ' (adjacent to clue ' || (cand.adj->>'clue') || ' at Row ' || (cand.adj->>'cr') || ', Col ' || (cand.adj->>'cc') || ').' else '.' end;
  end if;

  select coalesce(max(hr.seq), 0) + 1 into next_seq
  from ngame_private.fence_hint_reveals hr
  where hr.match_id = game.id;

  insert into ngame_private.fence_hint_reveals (match_id, cycle, seq, used_by, kind, r, c, should_be_line, explanation)
  values (game.id, game.hint_cycle, next_seq, actor, cand.kind, cand.r, cand.c, cand.should_be_line, expl);

  new_rem := game.hints_remaining - 1;
  update ngame_private.fence_matches
  set
    hints_remaining = new_rem,
    total_hints_used = game.total_hints_used + 1,
    hint_cooldown_until = case when new_rem = 0 then instant + interval '2 minutes' else null end
  where id = game.id;

  update ngame_private.fence_match_players set last_seen = instant where fence_match_players.match_id = game.id and fence_match_players.user_id = actor;

  perform ngame_private.log_fence_activity(game.id, 'hint_used', actor, 'used a shared hint (' || new_rem || '/5 left).');
  if new_rem = 0 then
    perform ngame_private.log_fence_activity(game.id, 'hint_cooldown', null, 'Hint cooldown started (2 minutes).');
  end if;

  return jsonb_build_object(
    'kind', cand.kind,
    'r', cand.r,
    'c', cand.c,
    'should_be_line', cand.should_be_line,
    'explanation', expl,
    'hints_remaining', new_rem,
    'cooldown_until', case when new_rem = 0 then instant + interval '2 minutes' else null end
  );
end $$;

create or replace function public.end_fence_match(match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  game ngame_private.fence_matches;
  instant timestamptz := clock_timestamp();
begin
  perform ngame_private.require_local_match_tester();
  select * into game from ngame_private.fence_matches fm where fm.id = end_fence_match.match_id for update;
  if not found or game.phase = 'ended' or game.host_id <> actor then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  update ngame_private.fence_matches
  set phase = 'ended', end_reason = 'ended_early', ended_at = instant
  where id = game.id;
  update ngame_private.fence_match_players
  set status = case when status = 'solving' then 'surrendered' else status end
  where fence_match_players.match_id = game.id;
  delete from ngame_private.fence_hint_votes where fence_hint_votes.match_id = game.id;
  perform ngame_private.log_fence_activity(game.id, 'ended_early', actor, 'ended the match early.');
  perform ngame_private.emit_fence_match_notifications(game.id, 'ended_early');
  return jsonb_build_object('ok', true);
end $$;

-- ==================== PROFILE STATS & ADMIN INTEGRATION ====================

create or replace function public.get_fence_profile_stats()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare actor uuid := auth.uid();
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'solo_completed', (select count(*)::integer from ngame_private.fence_solo_completions where user_id = actor and completed),
    'solo_unassisted', (select count(*)::integer from ngame_private.fence_solo_completions where user_id = actor and completed and not assisted),
    'solo_assisted', (select count(*)::integer from ngame_private.fence_solo_completions where user_id = actor and completed and assisted),
    'multiplayer_played', (select count(*)::integer from ngame_private.fence_match_players fp join ngame_private.fence_matches fm on fm.id = fp.match_id where fp.user_id = actor and fm.phase = 'ended'),
    'multiplayer_wins', (select count(*)::integer from ngame_private.fence_matches fm where fm.winner_id = actor and fm.phase = 'ended'),
    'multiplayer_finished', (select count(*)::integer from ngame_private.fence_match_players fp join ngame_private.fence_matches fm on fm.id = fp.match_id where fp.user_id = actor and fm.phase = 'ended' and fp.status = 'finished'),
    'total_hints_used', coalesce((select sum(hints_used)::integer from ngame_private.fence_solo_completions where user_id = actor), 0),
    'total_incorrect_attempts', coalesce((select sum(incorrect_attempts)::integer from ngame_private.fence_solo_completions where user_id = actor), 0)
      + coalesce((select sum(incorrect_attempts)::integer from ngame_private.fence_match_players where user_id = actor), 0),
    'by_difficulty', (public.get_fence_solo_stats()->'by_difficulty'),
    'recent_matches', coalesce((
      select jsonb_agg(item order by played_at desc)
      from (
        select
          fm.created_at as played_at,
          jsonb_build_object(
            'id', fm.id,
            'mode', 'Multiplayer',
            'difficulty', fm.difficulty,
            'puzzle_id', fm.puzzle_id,
            'finish_rank', fp.finish_rank,
            'elapsed_seconds', fp.elapsed_seconds,
            'status', fp.status,
            'incorrect_attempts', fp.incorrect_attempts,
            'hints_used', fm.total_hints_used,
            'outcome', case
              when fm.winner_id = actor then 'Won (#1)'
              when fp.status = 'finished' then 'Rank #' || fp.finish_rank
              when fp.status = 'surrendered' then 'Did Not Finish'
              else initcap(fp.status)
            end,
            'played_at', fm.created_at
          ) as item
        from ngame_private.fence_match_players fp
        join ngame_private.fence_matches fm on fm.id = fp.match_id
        where fp.user_id = actor and fm.phase = 'ended'
        union all
        select
          fsc.created_at as played_at,
          jsonb_build_object(
            'id', fsc.id,
            'mode', 'Solo',
            'difficulty', fsc.difficulty,
            'puzzle_id', fsc.puzzle_id,
            'finish_rank', null,
            'elapsed_seconds', fsc.elapsed_seconds,
            'status', case when fsc.completed then 'finished' else 'dnf' end,
            'incorrect_attempts', fsc.incorrect_attempts,
            'hints_used', fsc.hints_used,
            'outcome', case when fsc.completed and not fsc.assisted then 'Solved (Unassisted)' when fsc.completed then 'Solved (Assisted)' else 'Incomplete' end,
            'played_at', fsc.created_at
          ) as item
        from ngame_private.fence_solo_completions fsc
        where fsc.user_id = actor
        order by played_at desc
        limit 25
      ) recent
    ), '[]'::jsonb)
  );
end $$;

create or replace function public.admin_get_overview()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := ngame_private.require_admin_mfa();
  instant timestamptz := clock_timestamp();
  active_rooms jsonb;
  recent_logs jsonb;
  word_summary jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
    'room_id', r.id,
    'code', r.code,
    'game_type', r.game_type,
    'is_own_room', exists (select 1 from ngame_private.room_members rm where rm.room_id = r.id and rm.user_id = actor),
    'member_count', (select count(*)::integer from ngame_private.room_members rm where rm.room_id = r.id),
    'online_count', (select count(*)::integer from ngame_private.room_members rm where rm.room_id = r.id and rm.last_seen > instant - interval '60 seconds'),
    'match_id', coalesce(m.id, fm.id),
    'match_phase', coalesce(m.phase, fm.phase),
    'language', coalesce(m.language, fm.difficulty),
    'created_at', r.created_at
  ) order by r.created_at desc), '[]'::jsonb)
  into active_rooms
  from ngame_private.rooms r
  left join ngame_private.matches m on m.room_id = r.id and m.phase <> 'ended' and r.game_type = 'mix_match'
  left join ngame_private.fence_matches fm on fm.room_id = r.id and fm.phase <> 'ended' and r.game_type = 'building_fence'
  where r.expires_at > instant;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', l.id,
    'action', l.action,
    'target_id', l.target_id,
    'details', l.details,
    'created_at', l.created_at
  ) order by l.created_at desc), '[]'::jsonb)
  into recent_logs
  from (select * from ngame_private.admin_audit_logs order by created_at desc limit 25) l;

  select coalesce(jsonb_agg(jsonb_build_object(
    'language', ws.language, 'level', ws.level, 'total', ws.total, 'disabled', ws.disabled
  ) order by ws.language, ws.level), '[]'::jsonb)
  into word_summary
  from (
    select language, level, count(*)::integer as total, count(*) filter (where disabled)::integer as disabled
    from ngame_private.word_assets
    group by language, level
  ) ws;

  return jsonb_build_object(
    'active_rooms', active_rooms,
    'recent_logs', recent_logs,
    'word_summary', word_summary,
    'fence_puzzle_counts', coalesce((
      select jsonb_agg(jsonb_build_object('difficulty', fp.difficulty, 'total', count(*)::integer))
      from ngame_private.fence_puzzles fp group by fp.difficulty
    ), '[]'::jsonb),
    'stats', jsonb_build_object(
      'active_room_count', jsonb_array_length(active_rooms),
      'active_match_count', (select count(*)::integer from ngame_private.matches where phase <> 'ended')
        + (select count(*)::integer from ngame_private.fence_matches where phase <> 'ended'),
      'registered_players', (select count(*)::integer from ngame_private.player_names),
      'active_seats', (select count(*)::integer from ngame_private.match_seats where active)
        + (select count(*)::integer from ngame_private.fence_match_players where status = 'solving')
    )
  );
end $$;

create or replace function public.admin_end_match(match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare actor uuid := ngame_private.require_admin_mfa(); instant timestamptz := clock_timestamp();
begin
  update ngame_private.matches m set phase = 'ended', end_reason = 'admin_ended', ended_at = instant where m.id = admin_end_match.match_id and m.phase <> 'ended';
  if found then
    delete from ngame_private.answer_queue q where q.match_id = admin_end_match.match_id;
    update ngame_private.match_seats s set active = false where s.match_id = admin_end_match.match_id;
    insert into ngame_private.admin_audit_logs(admin_id, action, target_id) values (actor, 'end_match', admin_end_match.match_id::text);
    perform ngame_private.emit_match_result_notifications(admin_end_match.match_id, 'admin_ended');
    return jsonb_build_object('ok', true);
  end if;

  update ngame_private.fence_matches fm set phase = 'ended', end_reason = 'admin_ended', ended_at = instant where fm.id = admin_end_match.match_id and fm.phase <> 'ended';
  if found then
    update ngame_private.fence_match_players fp
    set status = case when status = 'solving' then 'surrendered' else status end
    where fp.match_id = admin_end_match.match_id;
    delete from ngame_private.fence_hint_votes hv where hv.match_id = admin_end_match.match_id;
    insert into ngame_private.admin_audit_logs(admin_id, action, target_id) values (actor, 'end_fence_match', admin_end_match.match_id::text);
    perform ngame_private.emit_fence_match_notifications(admin_end_match.match_id, 'admin_ended');
    return jsonb_build_object('ok', true);
  end if;

  return jsonb_build_object('error', 'unavailable');
end $$;

-- Execute rights (revoke ALL first then grant explicitly to authenticated; guest solo stat fetch allowed for anon)
revoke all on function
  ngame_private.log_fence_activity(uuid, text, uuid, text),
  ngame_private.emit_fence_match_notifications(uuid, text),
  ngame_private.recalculate_fence_match(uuid),
  ngame_private.create_game_room(text),
  ngame_private.join_game_room(text, text)
from public, anon, authenticated;

grant execute on function
  public.create_game_room(),
  public.create_fence_room(),
  public.join_game_room(text, text),
  public.get_fence_solo_stats(),
  public.record_fence_solo_completion(jsonb),
  public.start_fence_match(uuid, jsonb),
  public.transfer_fence_seat(uuid, text),
  public.get_fence_match(uuid, text),
  public.save_fence_board(uuid, text, text, text),
  public.submit_fence_finish(uuid, text, text, text),
  public.surrender_fence_match(uuid, text),
  public.vote_fence_hint(uuid, boolean, text),
  public.use_fence_hint(uuid, text),
  public.end_fence_match(uuid),
  public.get_fence_profile_stats()
to authenticated;

grant execute on function public.get_fence_solo_stats() to anon;
