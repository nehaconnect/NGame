-- Complete match lifecycle, settings, progression, unsolved-word timeout,
-- level-change announcements, lock-free reads, profile/history, invitations,
-- and MFA-protected administration. Preserves the local_match_testers gate
-- on multiplayer gameplay RPCs until final release verification.

-- 1. Alphanumeric 6-character room codes (36^6 space)
create or replace function ngame_private.random_room_code() returns text
language plpgsql volatile set search_path = '' as $$
declare
  alphabet constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  raw_hex text := replace(gen_random_uuid()::text, '-', '');
  code text := '';
  i integer;
  byte_val integer;
begin
  for i in 0..5 loop
    byte_val := ('x' || substr(raw_hex, i * 2 + 1, 2))::bit(8)::integer;
    code := code || substr(alphabet, (byte_val % 36) + 1, 1);
  end loop;
  return code;
end $$;
revoke all on function ngame_private.random_room_code() from public, anon, authenticated;

alter table ngame_private.rooms
  alter column code set default ngame_private.random_room_code();

-- 2. Locale-independent answer normalization (handles Spanish accents + NFC)
create or replace function ngame_private.normalize_answer(input text) returns text
language sql immutable set search_path = '' as $$
  select upper(translate(normalize(trim(coalesce(input, '')), NFC), 'áéíóúüñ', 'ÁÉÍÓÚÜÑ'));
$$;
revoke all on function ngame_private.normalize_answer(text) from public, anon, authenticated;

-- 3. Schema extensions for matches, rounds, word_assets, profiles, solo, invites, admin
alter table ngame_private.matches drop constraint if exists matches_phase_check;
alter table ngame_private.matches
  add column if not exists progression_mode text not null default 'auto',
  add column if not exists progression_interval integer not null default 7,
  add column if not exists progression_counter integer not null default 0,
  add column if not exists current_level integer not null default 2,
  add column if not exists next_level integer,
  add column if not exists next_language text,
  add column if not exists next_screen_count integer,
  add column if not exists overlap_enabled boolean not null default false,
  add column if not exists unsolved_seconds integer not null default 180,
  add column if not exists ended_at timestamptz,
  add column if not exists solved_words integer not null default 0,
  add column if not exists skipped_words integer not null default 0;

alter table ngame_private.matches
  add constraint matches_phase_check check (phase in ('countdown', 'level_announce', 'playing', 'tie_breaker', 'ended')),
  drop constraint if exists matches_progression_mode_check,
  add constraint matches_progression_mode_check check (progression_mode in ('auto', 'manual')),
  drop constraint if exists matches_progression_interval_check,
  add constraint matches_progression_interval_check check (progression_interval between 1 and 50),
  drop constraint if exists matches_current_level_check,
  add constraint matches_current_level_check check (current_level between 2 and 10),
  drop constraint if exists matches_next_level_check,
  add constraint matches_next_level_check check (next_level is null or next_level between 2 and 10),
  drop constraint if exists matches_next_language_check,
  add constraint matches_next_language_check check (next_language is null or next_language in ('en', 'es', 'hi', 'ko')),
  drop constraint if exists matches_next_screen_count_check,
  add constraint matches_next_screen_count_check check (next_screen_count is null or next_screen_count between 2 and 10),
  drop constraint if exists matches_unsolved_seconds_check,
  add constraint matches_unsolved_seconds_check check (unsolved_seconds = 0 or (unsolved_seconds between 30 and 600));

alter table ngame_private.match_rounds drop constraint if exists match_rounds_phase_check;
alter table ngame_private.match_rounds
  add column if not exists unsolved_deadline timestamptz;
alter table ngame_private.match_rounds
  add constraint match_rounds_phase_check check (phase in ('announcing', 'playing', 'revealed'));

alter table ngame_private.word_assets
  add column if not exists disabled boolean not null default false,
  add column if not exists source text not null default 'NGame Authored Curated Corpus',
  add column if not exists license text not null default 'CC0 / NGame Original Authored';

create table if not exists ngame_private.player_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  notif_invites boolean not null default true,
  notif_matches boolean not null default true,
  notif_push boolean not null default false,
  reduced_motion boolean not null default false,
  high_contrast boolean not null default false,
  is_admin boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists ngame_private.solo_matches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  language text not null check (language in ('en', 'es', 'hi', 'ko')),
  start_level integer not null check (start_level between 2 and 10),
  word_count integer not null check (word_count between 1 and 50),
  solved_words integer not null default 0,
  skipped_words integer not null default 0,
  score integer not null default 0,
  completed boolean not null default false,
  end_reason text not null default 'completed',
  duration_seconds integer not null default 0,
  created_at timestamptz not null default now(),
  ended_at timestamptz not null default now()
);

create table if not exists ngame_private.room_invitations (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references ngame_private.rooms(id) on delete cascade,
  from_user_id uuid not null references auth.users(id) on delete cascade,
  to_user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'dismissed')),
  created_at timestamptz not null default now(),
  unique (room_id, to_user_id)
);

create table if not exists ngame_private.admin_audit_logs (
  id bigint generated always as identity primary key,
  admin_id uuid not null references auth.users(id) on delete cascade,
  action text not null,
  target_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table ngame_private.player_profiles enable row level security;
alter table ngame_private.solo_matches enable row level security;
alter table ngame_private.room_invitations enable row level security;
alter table ngame_private.admin_audit_logs enable row level security;
revoke all on ngame_private.player_profiles, ngame_private.solo_matches, ngame_private.room_invitations, ngame_private.admin_audit_logs from public, anon, authenticated;

-- 4. Updated sweep_match: handles 2h limit, 5m abandonment, 60s seat expiry,
--    answer_deadline, unsolved_deadline, and host transfer (including during level_announce)
create or replace function ngame_private.sweep_match(target_match uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  game ngame_private.matches;
  room_id_value uuid;
  instant timestamptz := clock_timestamp();
  latest_seen timestamptz;
  replacement uuid;
  best integer;
  tied_count integer;
  front uuid;
  next_player uuid;
  round_row ngame_private.match_rounds;
begin
  select room_id into room_id_value from ngame_private.matches where id = target_match;
  if not found then return; end if;

  perform 1 from ngame_private.rooms where id = room_id_value for update;
  select * into game from ngame_private.matches where id = target_match for update;
  if game.phase = 'ended' then return; end if;

  select max(last_seen) into latest_seen from ngame_private.match_seats where match_id = game.id;

  -- 2-hour overall match cap ends the match as completed
  if instant >= game.created_at + interval '2 hours' then
    if game.phase = 'tie_breaker' then
      select max(score) into best from ngame_private.match_seats where match_id = game.id and tie_eligible;
      select count(*) into tied_count from ngame_private.match_seats where match_id = game.id and tie_eligible and score = best;
      update ngame_private.matches set
        phase = 'ended',
        end_reason = 'completed_time_limit',
        ended_at = instant,
        winner_id = case when tied_count = 1
          then (select user_id from ngame_private.match_seats where match_id = game.id and tie_eligible and score = best limit 1)
          else null end
      where id = game.id;
    else
      select max(score) into best from ngame_private.match_seats where match_id = game.id;
      select count(*) into tied_count from ngame_private.match_seats where match_id = game.id and score = best;
      update ngame_private.matches set
        phase = 'ended',
        end_reason = 'completed_time_limit',
        ended_at = instant,
        winner_id = case when tied_count = 1
          then (select user_id from ngame_private.match_seats where match_id = game.id and score = best limit 1)
          else null end
      where id = game.id;
    end if;
    delete from ngame_private.answer_queue where match_id = game.id;
    update ngame_private.match_seats set active = false where match_id = game.id;
    return;
  end if;

  -- 5-minute full-match abandonment
  if latest_seen <= instant - interval '5 minutes' then
    update ngame_private.matches set phase = 'ended', end_reason = 'abandoned', ended_at = instant where id = game.id;
    delete from ngame_private.answer_queue where match_id = game.id;
    update ngame_private.match_seats set active = false where match_id = game.id;
    return;
  end if;

  -- 60-second per-seat disconnect expiry
  update ngame_private.match_seats
  set active = false
  where match_id = game.id and active and last_seen <= instant - interval '60 seconds';

  -- Host transfer if current host lost seat
  if not exists (select 1 from ngame_private.match_seats where match_id = game.id and user_id = game.host_id and active) then
    select s.user_id into replacement
    from ngame_private.match_seats s
    join ngame_private.room_members rm on rm.room_id = game.room_id and rm.user_id = s.user_id
    where s.match_id = game.id and s.active
    order by rm.joined_at, s.user_id limit 1;
    if replacement is not null then
      update ngame_private.matches set host_id = replacement where id = game.id;
      update ngame_private.rooms set host_id = replacement where id = game.room_id;
    end if;
  end if;

  select * into round_row from ngame_private.match_rounds r where r.match_id = game.id for update;
  if not found or round_row.phase <> 'playing' then return; end if;

  -- Unsolved-word timeout: reveals without awarding points
  if round_row.unsolved_deadline is not null and round_row.unsolved_deadline <= instant then
    delete from ngame_private.answer_queue q where q.match_id = game.id;
    update ngame_private.match_rounds
    set phase = 'revealed', answer_deadline = null, unsolved_deadline = null, version = version + 1
    where match_id = game.id;
    update ngame_private.matches set skipped_words = skipped_words + 1 where id = game.id;
    return;
  end if;

  -- Front-of-queue answer deadline or inactive-front eviction
  select q.user_id into front from ngame_private.answer_queue q where q.match_id = game.id order by q.sequence_id limit 1;
  if front is not null and (round_row.answer_deadline <= instant or not exists
      (select 1 from ngame_private.match_seats s where s.match_id = game.id and s.user_id = front and s.active)) then
    delete from ngame_private.answer_queue q where q.match_id = game.id and q.user_id = front;
    update ngame_private.match_seats set cooldown_until = instant + interval '30 seconds' where match_id = game.id and user_id = front;
    select q.user_id into next_player from ngame_private.answer_queue q where q.match_id = game.id order by q.sequence_id limit 1;
    update ngame_private.match_rounds set
      version = version + 1,
      answer_deadline = case when next_player is null then null else instant + make_interval(secs => game.answer_seconds) end
    where match_id = game.id;
  end if;
end $$;
revoke all on function ngame_private.sweep_match(uuid) from public, anon, authenticated;

-- 5. Bounded unattended sweep including expired rooms & unsolved deadlines
create or replace function ngame_private.sweep_due_matches(batch_size integer default 100) returns integer
language plpgsql security definer set search_path = '' as $$
declare item record; processed integer := 0; instant timestamptz := clock_timestamp();
begin
  if batch_size is null or batch_size < 1 or batch_size > 100 then raise exception 'Invalid batch size'; end if;
  for item in
    select m.id from ngame_private.matches m
    where m.phase <> 'ended' and (
      m.created_at <= instant - interval '2 hours'
      or exists (select 1 from ngame_private.match_seats s where s.match_id = m.id and s.active and s.last_seen <= instant - interval '60 seconds')
      or exists (select 1 from ngame_private.match_rounds r where r.match_id = m.id and r.phase = 'playing'
        and (r.answer_deadline <= instant or (r.unsolved_deadline is not null and r.unsolved_deadline <= instant)))
      or not exists (select 1 from ngame_private.match_seats s where s.match_id = m.id and s.last_seen > instant - interval '5 minutes')
    ) order by m.created_at, m.id limit batch_size
  loop
    begin
      perform ngame_private.sweep_match(item.id);
      processed := processed + 1;
    exception when others then
      raise warning 'NGame maintenance could not process match %', item.id;
    end;
  end loop;

  -- Clean up expired rooms that have no matches referencing them
  delete from ngame_private.rooms r
  where r.expires_at <= instant
    and not exists (select 1 from ngame_private.matches m where m.room_id = r.id);

  return processed;
end $$;
revoke all on function ngame_private.sweep_due_matches(integer) from public, anon, authenticated;

-- 6. Updated room creation/join/read/leave with opportunistic bounded sweep
create or replace function ngame_private.create_game_room() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); created ngame_private.rooms; tries integer := 0; attempt_count integer;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'Authentication required' using errcode = '42501'; end if;
  perform ngame_private.sweep_due_matches(5);
  insert into ngame_private.create_limits(user_id, window_started, attempts) values (actor, now(), 1)
  on conflict (user_id) do update set
    attempts = case when ngame_private.create_limits.window_started <= now() - interval '1 hour' then 1 else ngame_private.create_limits.attempts + 1 end,
    window_started = case when ngame_private.create_limits.window_started <= now() - interval '1 hour' then now() else ngame_private.create_limits.window_started end
  returning attempts into attempt_count;
  if attempt_count > 5 then return jsonb_build_object('error', 'unavailable'); end if;
  loop
    begin
      insert into ngame_private.rooms(host_id) values (actor) returning * into created;
      exit;
    exception when unique_violation then
      tries := tries + 1;
      if tries >= 5 then raise exception 'Room creation temporarily unavailable'; end if;
    end;
  end loop;
  insert into ngame_private.room_members(room_id, user_id) values (created.id, actor);
  return jsonb_build_object('id', created.id, 'code', created.code, 'host_id', created.host_id, 'is_host', true);
end $$;

create or replace function ngame_private.join_game_room(room_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); found_room ngame_private.rooms; member_count integer; attempt_count integer;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'Authentication required' using errcode = '42501'; end if;
  perform ngame_private.sweep_due_matches(5);
  insert into ngame_private.join_limits(user_id, window_started, attempts) values (actor, now(), 1)
  on conflict (user_id) do update set
    attempts = case when ngame_private.join_limits.window_started <= now() - interval '1 minute' then 1 else ngame_private.join_limits.attempts + 1 end,
    window_started = case when ngame_private.join_limits.window_started <= now() - interval '1 minute' then now() else ngame_private.join_limits.window_started end
  returning attempts into attempt_count;
  if attempt_count > 10 then return jsonb_build_object('error', 'unavailable'); end if;
  select * into found_room from ngame_private.rooms where code = upper(trim(room_code)) and expires_at > now() for update;
  if not found then return jsonb_build_object('error', 'unavailable'); end if;
  select count(*) into member_count from ngame_private.room_members where room_id = found_room.id;
  if member_count >= 12 and not exists (select 1 from ngame_private.room_members where room_id = found_room.id and user_id = actor) then
    return jsonb_build_object('error', 'unavailable');
  end if;
  insert into ngame_private.room_members(room_id, user_id, last_seen) values (found_room.id, actor, clock_timestamp())
  on conflict (room_id, user_id) do update set last_seen = clock_timestamp();
  return jsonb_build_object('id', found_room.id, 'code', found_room.code, 'host_id', found_room.host_id, 'is_host', found_room.host_id = actor);
end $$;

create or replace function ngame_private.get_game_room(room_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); result jsonb; instant timestamptz := clock_timestamp(); member_last_seen timestamptz;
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
  -- Throttle heartbeat writes to at most once every 10 seconds
  if member_last_seen is null or member_last_seen <= instant - interval '10 seconds' then
    update ngame_private.room_members m set last_seen = instant where m.room_id = get_game_room.room_id and m.user_id = actor;
  end if;
  select jsonb_build_object(
    'id', r.id,
    'code', r.code,
    'host_id', r.host_id,
    'is_host', r.host_id = actor,
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
        'username', n.username,
        'is_host', m.user_id = r.host_id,
        'is_you', m.user_id = actor,
        'is_online', m.last_seen > instant - interval '60 seconds'
      ) order by m.joined_at, m.user_id)
      from ngame_private.room_members m
      join ngame_private.player_names n on n.user_id = m.user_id
      where m.room_id = r.id
    ), '[]'::jsonb)
  )
  into result from ngame_private.rooms r where r.id = get_game_room.room_id and r.expires_at > instant;
  if result is null then raise exception 'Room unavailable'; end if;
  return result;
end $$;

create or replace function public.leave_game_room(room_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  room ngame_private.rooms;
  live_match ngame_private.matches;
  new_host uuid;
  instant timestamptz := clock_timestamp();
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  select * into room from ngame_private.rooms r where r.id = leave_game_room.room_id for update;
  if not found then return jsonb_build_object('left', true); end if;

  -- If leaving during an active match, release seat and sweep match
  select * into live_match from ngame_private.matches m where m.room_id = room.id and m.phase <> 'ended' for update;
  if found then
    update ngame_private.match_seats set active = false where match_id = live_match.id and user_id = actor;
    delete from ngame_private.answer_queue where match_id = live_match.id and user_id = actor;
  end if;

  delete from ngame_private.room_members m where m.room_id = room.id and m.user_id = actor;

  select m.user_id into new_host from ngame_private.room_members m where m.room_id = room.id order by m.joined_at, m.user_id limit 1;
  if new_host is null then
    update ngame_private.rooms set expires_at = instant where id = room.id;
    if live_match.id is not null then
      update ngame_private.matches set phase = 'ended', end_reason = 'abandoned', ended_at = instant where id = live_match.id;
    end if;
  else
    if room.host_id = actor then
      update ngame_private.rooms set host_id = new_host where id = room.id;
    end if;
    if live_match.id is not null then
      perform ngame_private.sweep_match(live_match.id);
    end if;
  end if;
  return jsonb_build_object('left', true);
end $$;
revoke all on function public.leave_game_room(uuid) from public, anon, authenticated;
grant execute on function public.leave_game_room(uuid) to authenticated;

-- 7. Updated prepare_match_word supporting overlap, one-word screen override,
--    next_level/next_language, unsolved_deadline, and level-change announcements
drop function if exists ngame_private.prepare_match_word(uuid);
create or replace function ngame_private.prepare_match_word(game_id uuid, announce_level boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare
  game ngame_private.matches;
  word ngame_private.word_assets;
  target_lang text;
  target_level integer;
  target_screens integer;
  width integer;
  height integer;
  filled integer[];
  cell integer;
  next_cell integer;
  idx integer := 0;
  fragments jsonb := '[]'::jsonb;
  empty_row jsonb;
  empty_grid jsonb;
  instant timestamptz := clock_timestamp();
  round_start timestamptz;
begin
  select * into game from ngame_private.matches where id = game_id for update;
  target_lang := coalesce(game.next_language, game.language);
  target_level := coalesce(game.next_level, game.current_level, game.start_level);
  target_screens := coalesce(game.next_screen_count, game.screen_count);

  select w.* into word
  from ngame_private.word_assets w
  where w.language = target_lang
    and w.level = target_level
    and not w.disabled
    and not exists (select 1 from ngame_private.match_used_words u where u.match_id = game_id and u.word_id = w.id)
  order by gen_random_uuid()
  limit 1;

  if not found then
    raise exception 'No unused words available for these settings';
  end if;

  height := jsonb_array_length(word.mask);
  if height < 1 or height > 64 or jsonb_typeof(word.mask->0) <> 'array' then raise exception 'Invalid word mask'; end if;
  width := jsonb_array_length(word.mask->0);
  if width < 1 or width > 128
     or exists (select 1 from jsonb_array_elements(word.mask) r where jsonb_typeof(r) <> 'array' or jsonb_array_length(r) <> width)
     or exists (select 1 from jsonb_array_elements(word.mask) r cross join lateral jsonb_array_elements(r) c where jsonb_typeof(c) <> 'boolean') then
    raise exception 'Invalid word mask';
  end if;

  select array_agg(y * width + x order by gen_random_uuid())
  into filled
  from generate_series(0, height - 1) y
  cross join generate_series(0, width - 1) x
  where (word.mask->y->>x)::boolean;

  if coalesce(array_length(filled, 1), 0) < target_screens then
    raise exception 'Not enough filled cells';
  end if;

  select jsonb_agg(false) into empty_row from generate_series(1, width);
  select jsonb_agg(empty_row) into empty_grid from generate_series(1, height);
  for idx in 1..target_screens loop
    fragments := fragments || jsonb_build_array(empty_grid);
  end loop;

  idx := 0;
  foreach cell in array filled loop
    fragments := jsonb_set(fragments, array[(idx % target_screens)::text, (cell / width)::text, (cell % width)::text], 'true'::jsonb);
    if game.overlap_enabled and target_screens > 1 then
      fragments := jsonb_set(fragments, array[((idx + 1) % target_screens)::text, (cell / width)::text, (cell % width)::text], 'true'::jsonb);
    end if;
    idx := idx + 1;
  end loop;

  insert into ngame_private.match_used_words(match_id, word_id) values (game_id, word.id);

  update ngame_private.matches set
    language = target_lang,
    current_level = target_level,
    next_level = null,
    next_language = null,
    next_screen_count = null,
    phase = case when announce_level and game.phase <> 'tie_breaker' then 'level_announce' else game.phase end
  where id = game_id;

  round_start := greatest(instant, game.countdown_until);

  insert into ngame_private.match_rounds(match_id, answer, meaning, example, word_level, fragments, started_at, phase, unsolved_deadline)
  values (
    game_id, word.answer, word.meaning, word.example, word.level, fragments,
    round_start,
    case when announce_level and game.phase <> 'tie_breaker' then 'announcing' else 'playing' end,
    case when announce_level and game.phase <> 'tie_breaker' then null
         when game.unsolved_seconds = 0 then null
         else round_start + make_interval(secs => game.unsolved_seconds) end
  )
  on conflict (match_id) do update set
    answer = excluded.answer,
    meaning = excluded.meaning,
    example = excluded.example,
    word_level = excluded.word_level,
    fragments = excluded.fragments,
    started_at = excluded.started_at,
    phase = excluded.phase,
    answer_deadline = null,
    unsolved_deadline = excluded.unsolved_deadline,
    tie_breaker = (game.phase = 'tie_breaker'),
    version = ngame_private.match_rounds.version + 1;
end $$;
revoke all on function ngame_private.prepare_match_word(uuid, boolean) from public, anon, authenticated;

-- 8. start_game_match with full approved settings
create or replace function ngame_private.start_game_match(room_id uuid, settings jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  room ngame_private.rooms;
  match_id uuid;
  total integer;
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
  if not found or room.host_id <> actor or not exists (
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
     or lvl not between 2 and 10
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

-- 9. Host round start (after level announcement) & mid-match settings update
create or replace function ngame_private.start_game_round(match_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  game ngame_private.matches;
  round_row ngame_private.match_rounds;
  instant timestamptz := clock_timestamp();
begin
  select * into game from ngame_private.matches m where m.id = start_game_round.match_id for update;
  if not found or game.host_id <> actor or game.phase <> 'level_announce' then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  select * into round_row from ngame_private.match_rounds r where r.match_id = game.id for update;
  if not found or round_row.phase <> 'announcing' then
    raise exception 'Round not announcing';
  end if;

  update ngame_private.matches set phase = 'playing' where id = game.id;
  update ngame_private.match_rounds set
    phase = 'playing',
    started_at = instant,
    unsolved_deadline = case when game.unsolved_seconds = 0 then null else instant + make_interval(secs => game.unsolved_seconds) end,
    version = version + 1
  where match_rounds.match_id = game.id;

  return jsonb_build_object('phase', 'playing');
end $$;
revoke all on function ngame_private.start_game_round(uuid) from public, anon, authenticated;

create or replace function ngame_private.update_match_settings(match_id uuid, settings jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  game ngame_private.matches;
  req_level integer;
  req_lang text;
  req_screens integer;
  req_pmode text;
  req_pint integer;
  target_lang text;
  target_level integer;
begin
  select * into game from ngame_private.matches m where m.id = update_match_settings.match_id for update;
  if not found or game.host_id <> actor or game.phase = 'ended' then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if settings is null or jsonb_typeof(settings) <> 'object' then raise exception 'Invalid settings'; end if;

  begin
    req_level := (settings->>'level')::integer;
    req_lang := settings->>'language';
    req_screens := (settings->>'screen_count_override')::integer;
    req_pmode := coalesce(settings->>'progression_mode', game.progression_mode);
    req_pint := coalesce((settings->>'progression_interval')::integer, game.progression_interval);
  exception when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'Invalid settings';
  end;

  if (req_level is not null and req_level not between 2 and 10)
     or (req_lang is not null and req_lang not in ('en', 'es', 'hi', 'ko'))
     or (req_screens is not null and req_screens not between 2 and 10)
     or req_pmode not in ('auto', 'manual')
     or req_pint not between 1 and 50 then
    raise exception 'Invalid settings';
  end if;

  target_lang := coalesce(req_lang, game.next_language, game.language);
  target_level := coalesce(req_level, game.next_level, game.current_level);

  if not exists (
    select 1 from ngame_private.word_assets w
    where w.language = target_lang and w.level = target_level and not w.disabled
      and not exists (select 1 from ngame_private.match_used_words u where u.match_id = game.id and u.word_id = w.id)
  ) then
    raise exception 'No unused words available for that language and level';
  end if;

  update ngame_private.matches set
    next_level = coalesce(req_level, next_level),
    next_language = coalesce(req_lang, next_language),
    next_screen_count = coalesce(req_screens, next_screen_count),
    progression_mode = req_pmode,
    progression_interval = req_pint,
    -- Manual level change resets automatic progression counter per confirmed rules
    progression_counter = case when req_level is not null and req_level <> current_level then 0 else progression_counter end
  where id = game.id;

  return jsonb_build_object('ok', true);
end $$;
revoke all on function ngame_private.update_match_settings(uuid, jsonb) from public, anon, authenticated;

-- 10. Updated game_action, next_game_word, end_game_match
create or replace function ngame_private.game_action(match_id uuid, expected_version integer, action_type text, submitted_answer text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  game ngame_private.matches;
  round_row ngame_private.match_rounds;
  front uuid;
  instant timestamptz := clock_timestamp();
  next_player uuid;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'Forbidden' using errcode = '42501'; end if;
  select * into game from ngame_private.matches m where m.id = game_action.match_id for update;
  if not found or game.phase = 'ended' or not exists (
    select 1 from ngame_private.match_seats s where s.match_id = game.id and s.user_id = actor and s.active
  ) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  select * into round_row from ngame_private.match_rounds r where r.match_id = game.id for update;
  if not found or round_row.phase <> 'playing' or instant < game.countdown_until then
    raise exception 'Round unavailable';
  end if;
  if round_row.version is distinct from expected_version then
    return jsonb_build_object('error', 'stale');
  end if;

  select q.user_id into front from ngame_private.answer_queue q where q.match_id = game.id order by q.sequence_id limit 1;
  if front is not null and round_row.answer_deadline <= instant then
    delete from ngame_private.answer_queue q where q.match_id = game.id and q.user_id = front;
    update ngame_private.match_seats set cooldown_until = instant + interval '30 seconds' where match_seats.match_id = game.id and user_id = front;
    select q.user_id into next_player from ngame_private.answer_queue q where q.match_id = game.id order by q.sequence_id limit 1;
    update ngame_private.match_rounds set
      answer_deadline = case when next_player is null then null else instant + make_interval(secs => game.answer_seconds) end,
      version = version + 1
    where match_rounds.match_id = game.id;
    return jsonb_build_object('error', 'expired');
  end if;

  if action_type = 'raise' then
    if round_row.tie_breaker and not exists (
      select 1 from ngame_private.match_seats s where s.match_id = game.id and s.user_id = actor and s.tie_eligible
    ) then
      return jsonb_build_object('error', 'not_eligible');
    end if;
    if exists (select 1 from ngame_private.match_seats s where s.match_id = game.id and s.user_id = actor and s.cooldown_until > instant) then
      return jsonb_build_object('error', 'cooldown');
    end if;
    insert into ngame_private.answer_queue(match_id, user_id) values (game.id, actor) on conflict do nothing;
    if not found then return jsonb_build_object('error', 'queued'); end if;
    if front is null then
      update ngame_private.match_rounds set answer_deadline = instant + make_interval(secs => game.answer_seconds) where match_rounds.match_id = game.id;
    end if;
  elsif action_type = 'withdraw' then
    delete from ngame_private.answer_queue q where q.match_id = game.id and q.user_id = actor;
    if not found then return jsonb_build_object('error', 'not_queued'); end if;
    if front = actor then
      select q.user_id into next_player from ngame_private.answer_queue q where q.match_id = game.id order by q.sequence_id limit 1;
      update ngame_private.match_rounds set
        answer_deadline = case when next_player is null then null else instant + make_interval(secs => game.answer_seconds) end
      where match_rounds.match_id = game.id;
    end if;
  elsif action_type = 'answer' then
    if front is distinct from actor or submitted_answer is null or char_length(submitted_answer) > 100 then
      raise exception 'Forbidden' using errcode = '42501';
    end if;
    delete from ngame_private.answer_queue q where q.match_id = game.id and q.user_id = actor;
    if char_length(normalize(trim(submitted_answer), NFC)) = char_length(ngame_private.normalize_answer(submitted_answer))
       and ngame_private.normalize_answer(submitted_answer) = ngame_private.normalize_answer(round_row.answer) then
      if round_row.tie_breaker then
        update ngame_private.matches set winner_id = actor, phase = 'ended', end_reason = 'completed', ended_at = instant where id = game.id;
        update ngame_private.match_seats set active = false where match_seats.match_id = game.id;
      else
        update ngame_private.match_seats set score = score + round_row.word_level where match_seats.match_id = game.id and user_id = actor;
        update ngame_private.matches set solved_words = solved_words + 1 where id = game.id;
      end if;
      delete from ngame_private.answer_queue q where q.match_id = game.id;
      update ngame_private.match_rounds set phase = 'revealed', answer_deadline = null, unsolved_deadline = null where match_rounds.match_id = game.id;
    else
      update ngame_private.match_seats set
        score = score - case when round_row.tie_breaker then 0 else 1 end,
        cooldown_until = instant + interval '30 seconds'
      where match_seats.match_id = game.id and user_id = actor;
      select q.user_id into next_player from ngame_private.answer_queue q where q.match_id = game.id order by q.sequence_id limit 1;
      update ngame_private.match_rounds set
        answer_deadline = case when next_player is null then null else instant + make_interval(secs => game.answer_seconds) end
      where match_rounds.match_id = game.id;
    end if;
  elsif action_type = 'skip' and actor = game.host_id then
    delete from ngame_private.answer_queue q where q.match_id = game.id;
    update ngame_private.match_rounds set phase = 'revealed', answer_deadline = null, unsolved_deadline = null where match_rounds.match_id = game.id;
    if not round_row.tie_breaker then
      update ngame_private.matches set skipped_words = skipped_words + 1 where id = game.id;
    end if;
  else
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  update ngame_private.match_rounds set version = version + 1 where match_rounds.match_id = game.id returning version into expected_version;
  return jsonb_build_object('version', expected_version);
end $$;

create or replace function ngame_private.next_game_word(match_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  game ngame_private.matches;
  round_row ngame_private.match_rounds;
  best integer;
  tied integer;
  next_auto_level integer;
  target_lang text;
  target_level integer;
  announce boolean := false;
  instant timestamptz := clock_timestamp();
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'Forbidden' using errcode = '42501'; end if;
  select * into game from ngame_private.matches m where m.id = next_game_word.match_id for update;
  if not found or game.host_id <> actor or game.phase = 'ended' or not exists (
    select 1 from ngame_private.match_seats s where s.match_id = game.id and s.user_id = actor and s.active
  ) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  select * into round_row from ngame_private.match_rounds r where r.match_id = game.id for update;
  if not found or round_row.phase <> 'revealed' then raise exception 'Round not revealed'; end if;

  if not round_row.tie_breaker then
    game.completed_words := game.completed_words + 1;
    game.progression_counter := game.progression_counter + 1;
    update ngame_private.matches set
      completed_words = game.completed_words,
      progression_counter = game.progression_counter
    where id = game.id;
  end if;

  if game.completed_words >= game.word_count and not round_row.tie_breaker then
    select max(score) into best from ngame_private.match_seats where match_seats.match_id = game.id;
    select count(*) into tied from ngame_private.match_seats where match_seats.match_id = game.id and score = best;
    if tied = 1 then
      update ngame_private.matches set
        phase = 'ended',
        end_reason = 'completed',
        ended_at = instant,
        winner_id = (select user_id from ngame_private.match_seats where match_seats.match_id = game.id and score = best limit 1)
      where id = game.id;
      update ngame_private.match_seats set active = false where match_seats.match_id = game.id;
      return jsonb_build_object('phase', 'ended');
    end if;
    update ngame_private.match_seats set tie_eligible = (score = best) where match_seats.match_id = game.id;
    update ngame_private.matches set
      phase = 'tie_breaker',
      current_level = round_row.word_level,
      next_level = round_row.word_level,
      next_language = game.language
    where id = game.id;
    if not exists (
      select 1 from ngame_private.word_assets w
      where w.language = game.language and w.level = round_row.word_level and not w.disabled
        and not exists (select 1 from ngame_private.match_used_words u where u.match_id = game.id and u.word_id = w.id)
    ) then
      update ngame_private.matches set phase = 'ended', end_reason = 'completed', ended_at = instant, winner_id = null where id = game.id;
      update ngame_private.match_seats set active = false where match_seats.match_id = game.id;
      return jsonb_build_object('phase', 'ended');
    end if;
    perform ngame_private.prepare_match_word(game.id, false);
    return jsonb_build_object('phase', 'playing');
  end if;

  if round_row.tie_breaker then
    if not exists (
      select 1 from ngame_private.word_assets w
      where w.language = game.language and w.level = round_row.word_level and not w.disabled
        and not exists (select 1 from ngame_private.match_used_words u where u.match_id = game.id and u.word_id = w.id)
    ) then
      update ngame_private.matches set phase = 'ended', end_reason = 'completed', ended_at = instant, winner_id = null where id = game.id;
      update ngame_private.match_seats set active = false where match_seats.match_id = game.id;
      return jsonb_build_object('phase', 'ended');
    end if;
    perform ngame_private.prepare_match_word(game.id, false);
    return jsonb_build_object('phase', 'playing');
  end if;

  -- Check automatic progression if host has not queued an explicit next_level
  target_lang := coalesce(game.next_language, game.language);
  target_level := coalesce(game.next_level, game.current_level);
  if game.next_level is null and game.progression_mode = 'auto' and game.progression_counter >= game.progression_interval then
    select min(w.level) into next_auto_level
    from ngame_private.word_assets w
    where w.language = target_lang and w.level > game.current_level and not w.disabled
      and not exists (select 1 from ngame_private.match_used_words u where u.match_id = game.id and u.word_id = w.id);
    if next_auto_level is not null then
      target_level := next_auto_level;
      update ngame_private.matches set next_level = target_level, progression_counter = 0 where id = game.id;
    else
      update ngame_private.matches set progression_counter = 0 where id = game.id;
    end if;
  end if;

  announce := (target_level <> game.current_level);
  perform ngame_private.prepare_match_word(game.id, announce);
  return jsonb_build_object('phase', case when announce then 'level_announce' else 'playing' end);
end $$;

create or replace function ngame_private.end_game_match(match_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); game ngame_private.matches; instant timestamptz := clock_timestamp();
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'Forbidden' using errcode = '42501'; end if;
  select * into game from ngame_private.matches m where m.id = end_game_match.match_id for update;
  if not found or game.host_id <> actor or not exists (select 1 from ngame_private.match_seats s where s.match_id = game.id and s.user_id = actor) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if game.phase <> 'ended' then
    update ngame_private.matches set phase = 'ended', end_reason = 'ended_early', ended_at = instant where id = game.id;
    delete from ngame_private.answer_queue where match_id = game.id;
    update ngame_private.match_seats set active = false where match_seats.match_id = game.id;
  end if;
  return jsonb_build_object('match_id', game.id, 'phase', 'ended', 'end_reason', 'ended_early');
end $$;

-- 11. Lock-free read path in get_game_round + conditional maintenance trigger
create or replace function ngame_private.touch_match_seat(target_match uuid, transfer boolean default false) returns text
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  sid uuid;
  seat ngame_private.match_seats;
  game ngame_private.matches;
  round_row ngame_private.match_rounds;
  instant timestamptz := clock_timestamp();
  needs_sweep boolean := false;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then return 'forbidden'; end if;
  begin sid := (auth.jwt()->>'session_id')::uuid; exception when invalid_text_representation then return 'forbidden'; end;
  if sid is null then return 'forbidden'; end if;

  select * into game from ngame_private.matches m where m.id = target_match;
  if not found then return 'unavailable'; end if;
  if game.phase = 'ended' then return 'unavailable'; end if;

  select * into seat from ngame_private.match_seats s where s.match_id = target_match and s.user_id = actor;
  if not found then return 'forbidden'; end if;

  select * into round_row from ngame_private.match_rounds r where r.match_id = target_match;

  needs_sweep := (
    instant >= game.created_at + interval '2 hours'
    or (round_row.phase = 'playing' and (
      (round_row.answer_deadline is not null and round_row.answer_deadline <= instant)
      or (round_row.unsolved_deadline is not null and round_row.unsolved_deadline <= instant)
    ))
    or exists (select 1 from ngame_private.match_seats s where s.match_id = target_match and s.active and s.last_seen <= instant - interval '60 seconds')
    or not exists (select 1 from ngame_private.match_seats s where s.match_id = target_match and s.last_seen > instant - interval '5 minutes')
  );

  if needs_sweep then
    perform ngame_private.sweep_match(target_match);
    select * into game from ngame_private.matches m where m.id = target_match;
    if game.phase = 'ended' then return 'unavailable'; end if;
    select * into seat from ngame_private.match_seats s where s.match_id = target_match and s.user_id = actor;
  end if;

  if not seat.active then return 'seat_expired'; end if;
  if seat.session_id is not null and seat.session_id <> sid and not transfer then return 'seat_in_use'; end if;

  if seat.session_id is distinct from sid or seat.last_seen <= instant - interval '10 seconds' then
    update ngame_private.match_seats set session_id = sid, last_seen = instant
    where match_id = target_match and user_id = actor;
  end if;
  return 'ok';
end $$;

create or replace function ngame_private.get_game_round(match_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  game ngame_private.matches;
  round_row ngame_private.match_rounds;
  instant timestamptz := clock_timestamp();
  slide integer;
  players jsonb;
  queue jsonb;
  available_levels jsonb;
  payload jsonb;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'Forbidden' using errcode = '42501'; end if;
  select * into game from ngame_private.matches m where m.id = get_game_round.match_id;
  if not found or not exists (
    select 1 from ngame_private.match_seats s where s.match_id = game.id and s.user_id = actor and (s.active or game.phase = 'ended')
  ) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  select * into round_row from ngame_private.match_rounds r where r.match_id = game.id;
  if not found then raise exception 'Round unavailable'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'username', n.username,
    'score', s.score,
    'is_you', s.user_id = actor,
    'is_host', s.user_id = game.host_id,
    'active', s.active,
    'tie_eligible', s.tie_eligible,
    'cooldown_until', s.cooldown_until
  ) order by s.score desc, n.username), '[]'::jsonb)
  into players
  from ngame_private.match_seats s
  join ngame_private.player_names n on n.user_id = s.user_id
  where s.match_id = game.id;

  select coalesce(jsonb_agg(n.username order by q.sequence_id), '[]'::jsonb)
  into queue
  from ngame_private.answer_queue q
  join ngame_private.player_names n on n.user_id = q.user_id
  where q.match_id = game.id;

  select coalesce(jsonb_agg(distinct w.level order by w.level), '[]'::jsonb)
  into available_levels
  from ngame_private.word_assets w
  where w.language = coalesce(game.next_language, game.language) and not w.disabled
    and not exists (select 1 from ngame_private.match_used_words u where u.match_id = game.id and u.word_id = w.id);

  if instant >= game.countdown_until and round_row.phase = 'playing' and game.phase <> 'ended' then
    slide := mod(floor(greatest(0, extract(epoch from (instant - round_row.started_at))) / game.screen_seconds)::integer, jsonb_array_length(round_row.fragments));
  end if;

  payload := jsonb_build_object(
    'phase', case
      when game.phase = 'ended' then 'ended'
      when instant < game.countdown_until then 'countdown'
      when round_row.phase = 'announcing' or game.phase = 'level_announce' then 'level_announce'
      else round_row.phase
    end,
    'server_time', instant,
    'countdown_until', game.countdown_until,
    'created_at', game.created_at,
    'ended_at', game.ended_at,
    'end_reason', game.end_reason,
    'version', round_row.version,
    'level', round_row.word_level,
    'language', game.language,
    'word_count', game.word_count,
    'completed_words', game.completed_words,
    'solved_words', game.solved_words,
    'skipped_words', game.skipped_words,
    'screen_count', jsonb_array_length(round_row.fragments),
    'screen_seconds', game.screen_seconds,
    'answer_seconds', game.answer_seconds,
    'overlap_enabled', game.overlap_enabled,
    'progression_mode', game.progression_mode,
    'progression_interval', game.progression_interval,
    'next_level', game.next_level,
    'next_language', game.next_language,
    'next_screen_count', game.next_screen_count,
    'available_levels', available_levels,
    'slide', slide,
    'fragment', case when slide is null then null else round_row.fragments->slide end,
    'answer', case when round_row.phase = 'revealed' then round_row.answer else null end,
    'meaning', case when round_row.phase = 'revealed' then round_row.meaning else null end,
    'example', case when round_row.phase = 'revealed' then round_row.example else null end,
    'players', players,
    'queue', queue,
    'answer_deadline', round_row.answer_deadline,
    'unsolved_deadline', round_row.unsolved_deadline,
    'tie_breaker', round_row.tie_breaker,
    'is_host', game.host_id = actor,
    'winner', (select username from ngame_private.player_names where user_id = game.winner_id)
  );

  -- Only include all fragment layers after the round is officially revealed
  if round_row.phase = 'revealed' then
    payload := payload || jsonb_build_object('fragments', round_row.fragments);
  end if;

  return payload;
end $$;

-- 12. Gated public wrappers for start_game_round, update_match_settings, get_room_match
create or replace function public.get_room_match(room_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare game ngame_private.matches; round_row ngame_private.match_rounds; instant timestamptz := clock_timestamp();
begin
  perform ngame_private.require_local_match_tester();
  if not exists (select 1 from ngame_private.room_members m where m.room_id = get_room_match.room_id and m.user_id = auth.uid()) then
    raise exception 'Unavailable' using errcode = '42501';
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

create or replace function public.start_game_round(match_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare result text;
begin
  perform ngame_private.require_local_match_tester();
  result := ngame_private.touch_match_seat(match_id, false);
  if result <> 'ok' then return jsonb_build_object('error', result); end if;
  return ngame_private.start_game_round(match_id);
end $$;

create or replace function public.update_match_settings(match_id uuid, settings jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare result text;
begin
  perform ngame_private.require_local_match_tester();
  result := ngame_private.touch_match_seat(match_id, false);
  if result <> 'ok' then return jsonb_build_object('error', result); end if;
  return ngame_private.update_match_settings(match_id, settings);
end $$;

create or replace function public.get_available_word_counts() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('language', w.language, 'level', w.level, 'count', w.cnt) order by w.language, w.level)
    from (
      select language, level, count(*)::integer as cnt
      from ngame_private.word_assets
      where not disabled
      group by language, level
    ) w
  ), '[]'::jsonb);
end $$;

revoke all on function public.start_game_round(uuid), public.update_match_settings(uuid, jsonb), public.get_available_word_counts() from public, anon, authenticated;
grant execute on function public.start_game_round(uuid), public.update_match_settings(uuid, jsonb), public.get_available_word_counts() to authenticated;

-- 13. Solo history (registered users only), profile, private history & lifetime scores
create or replace function public.record_solo_match(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  lang text; lvl integer; wc integer; solved integer; skipped integer; sc integer; comp boolean; reason text; dur integer;
  created_id uuid;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) or not exists (select 1 from ngame_private.player_names where user_id = actor) then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if payload is null or jsonb_typeof(payload) <> 'object' then raise exception 'Invalid payload'; end if;
  lang := coalesce(payload->>'language', 'en');
  lvl := coalesce((payload->>'start_level')::integer, 2);
  wc := coalesce((payload->>'word_count')::integer, 10);
  solved := coalesce((payload->>'solved_words')::integer, 0);
  skipped := coalesce((payload->>'skipped_words')::integer, 0);
  sc := coalesce((payload->>'score')::integer, 0);
  comp := coalesce((payload->>'completed')::boolean, false);
  reason := coalesce(payload->>'end_reason', case when comp then 'completed' else 'ended_early' end);
  dur := greatest(0, coalesce((payload->>'duration_seconds')::integer, 0));

  if lang not in ('en', 'es', 'hi', 'ko') or lvl not between 2 and 10 or wc not between 1 and 50 or reason not in ('completed', 'completed_time_limit', 'ended_early') then
    raise exception 'Invalid solo match data';
  end if;

  insert into ngame_private.solo_matches(user_id, language, start_level, word_count, solved_words, skipped_words, score, completed, end_reason, duration_seconds)
  values (actor, lang, lvl, wc, solved, skipped, sc, comp and reason in ('completed', 'completed_time_limit'), reason, dur)
  returning id into created_id;

  return jsonb_build_object('id', created_id);
end $$;

create or replace function public.get_my_profile() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  uname text;
  prof ngame_private.player_profiles;
  solo_total integer;
  multi_total integer;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select username into uname from ngame_private.player_names where user_id = actor;
  insert into ngame_private.player_profiles(user_id) values (actor) on conflict (user_id) do nothing;
  select * into prof from ngame_private.player_profiles where user_id = actor;

  select coalesce(sum(score), 0)::integer into solo_total
  from ngame_private.solo_matches
  where user_id = actor and completed;

  select coalesce(sum(s.score), 0)::integer into multi_total
  from ngame_private.match_seats s
  join ngame_private.matches m on m.id = s.match_id
  where s.user_id = actor and m.phase = 'ended' and m.end_reason in ('completed', 'completed_time_limit');

  return jsonb_build_object(
    'username', uname,
    'display_name', prof.display_name,
    'notif_invites', prof.notif_invites,
    'notif_matches', prof.notif_matches,
    'notif_push', prof.notif_push,
    'reduced_motion', prof.reduced_motion,
    'high_contrast', prof.high_contrast,
    'is_admin', prof.is_admin,
    'solo_lifetime_score', solo_total,
    'multiplayer_lifetime_score', multi_total
  );
end $$;

create or replace function public.update_my_profile(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); dname text;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if payload is null or jsonb_typeof(payload) <> 'object' then raise exception 'Invalid payload'; end if;
  dname := left(trim(coalesce(payload->>'display_name', '')), 40);
  insert into ngame_private.player_profiles(user_id, display_name, notif_invites, notif_matches, notif_push, reduced_motion, high_contrast, updated_at)
  values (
    actor,
    dname,
    coalesce((payload->>'notif_invites')::boolean, true),
    coalesce((payload->>'notif_matches')::boolean, true),
    coalesce((payload->>'notif_push')::boolean, false),
    coalesce((payload->>'reduced_motion')::boolean, false),
    coalesce((payload->>'high_contrast')::boolean, false),
    now()
  )
  on conflict (user_id) do update set
    display_name = case when payload ? 'display_name' then dname else ngame_private.player_profiles.display_name end,
    notif_invites = coalesce((payload->>'notif_invites')::boolean, ngame_private.player_profiles.notif_invites),
    notif_matches = coalesce((payload->>'notif_matches')::boolean, ngame_private.player_profiles.notif_matches),
    notif_push = coalesce((payload->>'notif_push')::boolean, ngame_private.player_profiles.notif_push),
    reduced_motion = coalesce((payload->>'reduced_motion')::boolean, ngame_private.player_profiles.reduced_motion),
    high_contrast = coalesce((payload->>'high_contrast')::boolean, ngame_private.player_profiles.high_contrast),
    updated_at = now();
  return public.get_my_profile();
end $$;

create or replace function public.get_my_history() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); items jsonb;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(row_data order by played_at desc), '[]'::jsonb) into items
  from (
    select
      m.created_at as played_at,
      jsonb_build_object(
        'id', m.id,
        'mode', 'Multiplayer',
        'language', m.language,
        'word_count', m.word_count,
        'score', s.score,
        'outcome', case
          when m.end_reason in ('completed', 'completed_time_limit') and m.winner_id = actor then 'Won'
          when m.end_reason in ('completed', 'completed_time_limit') and m.winner_id is null then 'Tied'
          when m.end_reason in ('completed', 'completed_time_limit') then 'Completed'
          when m.end_reason = 'ended_early' then 'Ended Early'
          when m.end_reason = 'abandoned' then 'Abandoned'
          else coalesce(m.end_reason, 'Ended')
        end,
        'counts_toward_lifetime', m.end_reason in ('completed', 'completed_time_limit'),
        'played_at', m.created_at
      ) as row_data
    from ngame_private.match_seats s
    join ngame_private.matches m on m.id = s.match_id
    where s.user_id = actor and m.phase = 'ended'
    union all
    select
      sm.created_at as played_at,
      jsonb_build_object(
        'id', sm.id,
        'mode', 'Solo',
        'language', sm.language,
        'word_count', sm.word_count,
        'score', sm.score,
        'outcome', case when sm.completed then 'Completed' else 'Ended Early' end,
        'counts_toward_lifetime', sm.completed,
        'played_at', sm.created_at
      ) as row_data
    from ngame_private.solo_matches sm
    where sm.user_id = actor
    order by played_at desc
    limit 50
  ) combined;
  return items;
end $$;

revoke all on function public.record_solo_match(jsonb), public.get_my_profile(), public.update_my_profile(jsonb), public.get_my_history() from public, anon, authenticated;
grant execute on function public.record_solo_match(jsonb), public.get_my_profile(), public.update_my_profile(jsonb), public.get_my_history() to authenticated;

-- 14. In-app invitations & username search (never exposes emails or raw user_ids)
create or replace function public.search_players(query_text text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); clean text := trim(coalesce(query_text, ''));
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) or not exists (select 1 from ngame_private.player_names where user_id = actor) then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if char_length(clean) < 2 then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('username', n.username) order by n.username)
    from (
      select username from ngame_private.player_names
      where user_id <> actor and lower(username) like lower(clean) || '%'
      order by username limit 10
    ) n
  ), '[]'::jsonb);
end $$;

create or replace function public.send_room_invitation(room_id uuid, target_username text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); target_id uuid; room_row ngame_private.rooms; recent_count integer;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'Forbidden' using errcode = '42501'; end if;
  select * into room_row from ngame_private.rooms r where r.id = send_room_invitation.room_id and r.expires_at > now();
  if not found or not exists (select 1 from ngame_private.room_members m where m.room_id = room_row.id and m.user_id = actor) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  select count(*) into recent_count from ngame_private.room_invitations where from_user_id = actor and created_at > now() - interval '5 minutes';
  if recent_count >= 15 then return jsonb_build_object('error', 'rate_limited'); end if;
  select user_id into target_id from ngame_private.player_names where lower(username) = lower(trim(coalesce(target_username, '')));
  if target_id is null or target_id = actor then return jsonb_build_object('error', 'unavailable'); end if;
  insert into ngame_private.room_invitations(room_id, from_user_id, to_user_id, status)
  values (room_row.id, actor, target_id, 'pending')
  on conflict (room_id, to_user_id) do update set from_user_id = actor, status = 'pending', created_at = now();
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.get_my_invitations() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'Authentication required' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', i.id,
      'room_code', r.code,
      'from_username', fn.username,
      'created_at', i.created_at
    ) order by i.created_at desc)
    from ngame_private.room_invitations i
    join ngame_private.rooms r on r.id = i.room_id and r.expires_at > now()
    join ngame_private.player_names fn on fn.user_id = i.from_user_id
    where i.to_user_id = actor and i.status = 'pending'
  ), '[]'::jsonb);
end $$;

create or replace function public.dismiss_room_invitation(invitation_id uuid, new_status text default 'dismissed') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'Authentication required' using errcode = '42501'; end if;
  if new_status not in ('accepted', 'dismissed') then raise exception 'Invalid status'; end if;
  update ngame_private.room_invitations set status = new_status where id = invitation_id and to_user_id = actor;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.search_players(text), public.send_room_invitation(uuid, text), public.get_my_invitations(), public.dismiss_room_invitation(uuid, text) from public, anon, authenticated;
grant execute on function public.search_players(text), public.send_room_invitation(uuid, text), public.get_my_invitations(), public.dismiss_room_invitation(uuid, text) to authenticated;

-- 15. MFA-protected Admin RPCs (cannot alter player scores; logs all actions)
create or replace function ngame_private.require_admin_mfa() returns uuid
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from ngame_private.player_profiles p where p.user_id = actor and p.is_admin) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if coalesce(auth.jwt()->>'aal', '') <> 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  return actor;
end $$;
revoke all on function ngame_private.require_admin_mfa() from public, anon, authenticated;

create or replace function public.admin_get_overview() returns jsonb
language plpgsql security definer set search_path = '' as $$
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
    'is_own_room', exists (select 1 from ngame_private.room_members rm where rm.room_id = r.id and rm.user_id = actor),
    'member_count', (select count(*)::integer from ngame_private.room_members rm where rm.room_id = r.id),
    'online_count', (select count(*)::integer from ngame_private.room_members rm where rm.room_id = r.id and rm.last_seen > instant - interval '60 seconds'),
    'match_id', m.id,
    'match_phase', m.phase,
    'language', m.language,
    'created_at', r.created_at
  ) order by r.created_at desc), '[]'::jsonb)
  into active_rooms
  from ngame_private.rooms r
  left join ngame_private.matches m on m.room_id = r.id and m.phase <> 'ended'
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
    'language', language, 'level', level, 'total', count(*)::integer, 'disabled', count(*) filter (where disabled)::integer
  ) order by language, level), '[]'::jsonb)
  into word_summary
  from ngame_private.word_assets group by language, level;

  return jsonb_build_object(
    'active_rooms', active_rooms,
    'recent_logs', recent_logs,
    'word_summary', word_summary,
    'stats', jsonb_build_object(
      'active_room_count', jsonb_array_length(active_rooms),
      'active_match_count', (select count(*)::integer from ngame_private.matches where phase <> 'ended'),
      'registered_players', (select count(*)::integer from ngame_private.player_names),
      'active_seats', (select count(*)::integer from ngame_private.match_seats where active)
    )
  );
end $$;

create or replace function public.admin_end_match(match_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := ngame_private.require_admin_mfa(); instant timestamptz := clock_timestamp();
begin
  update ngame_private.matches set phase = 'ended', end_reason = 'admin_ended', ended_at = instant where id = admin_end_match.match_id and phase <> 'ended';
  if not found then return jsonb_build_object('error', 'unavailable'); end if;
  delete from ngame_private.answer_queue where match_id = admin_end_match.match_id;
  update ngame_private.match_seats set active = false where match_id = admin_end_match.match_id;
  insert into ngame_private.admin_audit_logs(admin_id, action, target_id) values (actor, 'end_match', admin_end_match.match_id::text);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_sweep_due() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := ngame_private.require_admin_mfa(); cleaned integer;
begin
  cleaned := ngame_private.sweep_due_matches(100);
  insert into ngame_private.admin_audit_logs(admin_id, action, details) values (actor, 'sweep_due', jsonb_build_object('cleaned', cleaned));
  return jsonb_build_object('cleaned', cleaned);
end $$;

create or replace function public.admin_toggle_word(word_id uuid, disable_word boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := ngame_private.require_admin_mfa();
begin
  update ngame_private.word_assets set disabled = coalesce(disable_word, true) where id = word_id;
  if not found then return jsonb_build_object('error', 'unavailable'); end if;
  insert into ngame_private.admin_audit_logs(admin_id, action, target_id, details)
  values (actor, 'toggle_word', word_id::text, jsonb_build_object('disabled', coalesce(disable_word, true)));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_list_words(lang text default 'en', lvl integer default 2) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := ngame_private.require_admin_mfa();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', id, 'language', language, 'level', level, 'answer', answer, 'disabled', disabled, 'source', source) order by answer)
    from ngame_private.word_assets
    where language = lang and level = lvl
  ), '[]'::jsonb);
end $$;

revoke all on function public.admin_get_overview(), public.admin_end_match(uuid), public.admin_sweep_due(), public.admin_toggle_word(uuid, boolean), public.admin_list_words(text, integer) from public, anon, authenticated;
grant execute on function public.admin_get_overview(), public.admin_end_match(uuid), public.admin_sweep_due(), public.admin_toggle_word(uuid, boolean), public.admin_list_words(text, integer) to authenticated;
