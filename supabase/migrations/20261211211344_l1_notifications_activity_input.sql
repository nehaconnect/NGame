-- Level 1 support, preferred input method, waiting room kick/roster, persistent notifications,
-- server-authoritative live match activity, and filled-cell fragment validation.

-- 1. Relax level constraints from [2, 10] to [1, 10] while keeping default = 2
alter table ngame_private.matches drop constraint if exists matches_start_level_check;
alter table ngame_private.matches add constraint matches_start_level_check check (start_level between 1 and 10);

alter table ngame_private.matches drop constraint if exists matches_current_level_check;
alter table ngame_private.matches add constraint matches_current_level_check check (current_level between 1 and 10);

alter table ngame_private.matches drop constraint if exists matches_next_level_check;
alter table ngame_private.matches add constraint matches_next_level_check check (next_level is null or next_level between 1 and 10);

alter table ngame_private.match_rounds drop constraint if exists match_rounds_word_level_check;
alter table ngame_private.match_rounds add constraint match_rounds_word_level_check check (word_level between 1 and 10);

alter table ngame_private.word_assets drop constraint if exists word_assets_level_check;
alter table ngame_private.word_assets add constraint word_assets_level_check check (level between 1 and 10);

alter table ngame_private.solo_matches drop constraint if exists solo_matches_start_level_check;
alter table ngame_private.solo_matches add constraint solo_matches_start_level_check check (start_level between 1 and 10);

-- 2. Player preferred input method ('keyboard' | 'glidewrite')
alter table ngame_private.player_profiles
  add column if not exists preferred_input_method text not null default 'keyboard'
  check (preferred_input_method in ('keyboard', 'glidewrite'));

-- 3. Persistent user notifications (private to user_id, never emails)
create table if not exists ngame_private.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null check (type in ('room_invite', 'match_result', 'match_update', 'platform_update')),
  title text not null,
  body text not null,
  link_view text not null default 'games',
  meta jsonb not null default '{}'::jsonb,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists notifications_user_unread_idx
  on ngame_private.notifications(user_id, is_read, created_at desc);
alter table ngame_private.notifications enable row level security;
revoke all on ngame_private.notifications from public, anon, authenticated;

-- 4. Server-authoritative live multiplayer activity feed (no secret answers, no submitted guesses)
create table if not exists ngame_private.match_activity (
  id bigserial primary key,
  match_id uuid not null references ngame_private.matches(id) on delete cascade,
  event_type text not null check (event_type in (
    'wrong_answer', 'correct_answer', 'raise_hand', 'withdraw_hand',
    'answer_timeout', 'word_skipped', 'level_changed', 'reconnected', 'host_transferred'
  )),
  actor_username text,
  message text not null,
  detail text,
  round_number integer not null default 1,
  created_at timestamptz not null default now()
);
create index if not exists match_activity_match_id_idx
  on ngame_private.match_activity(match_id, id desc);
alter table ngame_private.match_activity enable row level security;
revoke all on ngame_private.match_activity from public, anon, authenticated;

-- 5. Internal helpers: mask filled cell count, activity logging, match result & host notifications
create or replace function ngame_private.mask_filled_count(mask jsonb)
returns integer
language sql
immutable
set search_path = ''
as $$
  select coalesce((
    select count(*)::integer
    from jsonb_array_elements(mask) r
    cross join lateral jsonb_array_elements(r) c
    where (c::text = 'true')
  ), 0);
$$;

create or replace function ngame_private.log_match_activity(
  p_match_id uuid,
  p_event_type text,
  p_username text,
  p_message text,
  p_detail text default null,
  p_round integer default 1
) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into ngame_private.match_activity(match_id, event_type, actor_username, message, detail, round_number)
  values (p_match_id, p_event_type, p_username, p_message, p_detail, greatest(1, coalesce(p_round, 1)));
end $$;

create or replace function ngame_private.emit_match_result_notifications(p_match_id uuid, p_end_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  game ngame_private.matches;
  room_code text;
  winner_name text;
  seat_row record;
begin
  select * into game from ngame_private.matches m where m.id = p_match_id;
  if not found then return; end if;
  select r.code into room_code from ngame_private.rooms r where r.id = game.room_id;
  if game.winner_id is not null then
    select n.username into winner_name from ngame_private.player_names n where n.user_id = game.winner_id;
  end if;

  for seat_row in
    select s.user_id, s.score, coalesce(p.notif_matches, true) as wants_notif
    from ngame_private.match_seats s
    left join ngame_private.player_profiles p on p.user_id = s.user_id
    where s.match_id = game.id
  loop
    if seat_row.wants_notif then
      insert into ngame_private.notifications(user_id, type, title, body, link_view, meta)
      values (
        seat_row.user_id,
        'match_result',
        case
          when p_end_reason = 'abandoned' then 'Match ended — Abandoned'
          when p_end_reason = 'ended_early' then 'Match ended early'
          when p_end_reason = 'admin_ended' then 'Match ended by moderation'
          when game.winner_id = seat_row.user_id then 'Victory in Room ' || coalesce(room_code, '')
          when winner_name is not null then 'Match finished — ' || winner_name || ' won'
          else 'Match finished — Tied'
        end,
        'Room ' || coalesce(room_code, 'Private') || ' · Final score: ' || seat_row.score || ' pts (' || game.solved_words || '/' || game.word_count || ' solved).',
        'profile',
        jsonb_build_object(
          'match_id', game.id,
          'room_id', game.room_id,
          'room_code', room_code,
          'end_reason', p_end_reason,
          'score', seat_row.score,
          'winner', winner_name
        )
      );
    end if;
  end loop;
end $$;

-- 6. Profile & word counts updates
create or replace function public.get_available_word_counts()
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
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'language', w.language,
      'level', w.level,
      'count', w.cnt,
      'min_filled_cells', w.min_filled
    ) order by w.language, w.level)
    from (
      select wa.language, wa.level, count(*)::integer as cnt,
             min(ngame_private.mask_filled_count(wa.mask))::integer as min_filled
      from ngame_private.word_assets wa
      where not wa.disabled
      group by wa.language, wa.level
    ) w
  ), '[]'::jsonb);
end $$;

create or replace function public.get_my_profile()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
    'preferred_input_method', prof.preferred_input_method,
    'is_admin', prof.is_admin,
    'solo_lifetime_score', solo_total,
    'multiplayer_lifetime_score', multi_total
  );
end $$;

create or replace function public.update_my_profile(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare actor uuid := auth.uid(); dname text; pref_input text;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if payload is null or jsonb_typeof(payload) <> 'object' then raise exception 'Invalid payload'; end if;
  dname := left(trim(coalesce(payload->>'display_name', '')), 40);
  pref_input := payload->>'preferred_input_method';
  if pref_input is not null and pref_input not in ('keyboard', 'glidewrite') then
    raise exception 'Invalid preferred input method';
  end if;

  insert into ngame_private.player_profiles(
    user_id, display_name, notif_invites, notif_matches, notif_push, reduced_motion, high_contrast, preferred_input_method, updated_at
  )
  values (
    actor,
    dname,
    coalesce((payload->>'notif_invites')::boolean, true),
    coalesce((payload->>'notif_matches')::boolean, true),
    coalesce((payload->>'notif_push')::boolean, false),
    coalesce((payload->>'reduced_motion')::boolean, false),
    coalesce((payload->>'high_contrast')::boolean, false),
    coalesce(pref_input, 'keyboard'),
    now()
  )
  on conflict (user_id) do update set
    display_name = case when payload ? 'display_name' then dname else ngame_private.player_profiles.display_name end,
    notif_invites = coalesce((payload->>'notif_invites')::boolean, ngame_private.player_profiles.notif_invites),
    notif_matches = coalesce((payload->>'notif_matches')::boolean, ngame_private.player_profiles.notif_matches),
    notif_push = coalesce((payload->>'notif_push')::boolean, ngame_private.player_profiles.notif_push),
    reduced_motion = coalesce((payload->>'reduced_motion')::boolean, ngame_private.player_profiles.reduced_motion),
    high_contrast = coalesce((payload->>'high_contrast')::boolean, ngame_private.player_profiles.high_contrast),
    preferred_input_method = coalesce(pref_input, ngame_private.player_profiles.preferred_input_method),
    updated_at = now();
  return public.get_my_profile();
end $$;

-- 7. Record solo match allowing L1..L10
create or replace function public.record_solo_match(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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

  if lang not in ('en', 'es', 'hi', 'ko') or lvl not between 1 and 10 or wc not between 1 and 50 or reason not in ('completed', 'completed_time_limit', 'ended_early') then
    raise exception 'Invalid solo match data';
  end if;

  insert into ngame_private.solo_matches(user_id, language, start_level, word_count, solved_words, skipped_words, score, completed, end_reason, duration_seconds)
  values (actor, lang, lvl, wc, solved, skipped, sc, comp and reason in ('completed', 'completed_time_limit'), reason, dur)
  returning id into created_id;

  return jsonb_build_object('id', created_id);
end $$;

-- 8. Waiting room list, status, and host removal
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
      'is_host', r.host_id = actor,
      'host_username', hn.username,
      'member_count', (select count(*)::integer from ngame_private.room_members rm2 where rm2.room_id = r.id),
      'match_phase', coalesce((select m.phase from ngame_private.matches m where m.room_id = r.id and m.phase <> 'ended' limit 1), 'waiting'),
      'expires_at', r.expires_at
    ) order by rm.joined_at desc)
    from ngame_private.room_members rm
    join ngame_private.rooms r on r.id = rm.room_id and r.expires_at > instant
    join ngame_private.player_names hn on hn.user_id = r.host_id
    where rm.user_id = actor
  ), '[]'::jsonb);
end $$;

create or replace function ngame_private.get_game_room(room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
  if member_last_seen is null or member_last_seen <= instant - interval '10 seconds' then
    update ngame_private.room_members m set last_seen = instant where m.room_id = get_game_room.room_id and m.user_id = actor;
  end if;
  select jsonb_build_object(
    'id', r.id,
    'code', r.code,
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

create or replace function public.kick_room_member(room_id uuid, target_username text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  room ngame_private.rooms;
  target_id uuid;
  live_match ngame_private.matches;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  select * into room from ngame_private.rooms r where r.id = kick_room_member.room_id and r.expires_at > clock_timestamp() for update;
  if not found or room.host_id <> actor then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  select * into live_match from ngame_private.matches m where m.room_id = room.id and m.phase <> 'ended';
  if found then
    return jsonb_build_object('ok', false, 'error', 'Cannot remove players while a match is running');
  end if;
  select pn.user_id into target_id from ngame_private.player_names pn where lower(pn.username) = lower(trim(coalesce(target_username, '')));
  if target_id is null or target_id = actor then
    return jsonb_build_object('ok', false, 'error', 'Invalid player');
  end if;
  delete from ngame_private.room_members rm where rm.room_id = room.id and rm.user_id = target_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Player is not in this waiting room');
  end if;
  update ngame_private.room_invitations ri set status = 'dismissed'
  where ri.room_id = room.id and ri.to_user_id = target_id and ri.status = 'pending';

  insert into ngame_private.notifications(user_id, type, title, body, link_view, meta)
  values (
    target_id,
    'match_update',
    'Removed from Room ' || room.code,
    'The host removed you from waiting room ' || room.code || '.',
    'rooms',
    jsonb_build_object('room_id', room.id, 'room_code', room.code)
  );
  return jsonb_build_object('ok', true);
end $$;

-- 9. Persistent notification RPCs + room invitation notifications
create or replace function public.send_room_invitation(room_id uuid, target_username text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  target_id uuid;
  room_row ngame_private.rooms;
  recent_count integer;
  sender_name text;
  inv_id uuid;
  wants_invites boolean := true;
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
  select username into sender_name from ngame_private.player_names where user_id = actor;

  insert into ngame_private.room_invitations(room_id, from_user_id, to_user_id, status)
  values (room_row.id, actor, target_id, 'pending')
  on conflict (room_id, to_user_id) do update set from_user_id = actor, status = 'pending', created_at = now()
  returning id into inv_id;

  select coalesce(p.notif_invites, true) into wants_invites from ngame_private.player_profiles p where p.user_id = target_id;
  if wants_invites then
    insert into ngame_private.notifications(user_id, type, title, body, link_view, meta)
    values (
      target_id,
      'room_invite',
      'Room Invite from ' || coalesce(sender_name, 'Player'),
      coalesce(sender_name, 'A friend') || ' invited you to join Mix & Match room ' || room_row.code || '.',
      'rooms',
      jsonb_build_object('invitation_id', inv_id, 'room_id', room_row.id, 'room_code', room_row.code, 'from_username', sender_name)
    );
  end if;

  return jsonb_build_object('ok', true, 'invitation_id', inv_id);
end $$;

create or replace function public.dismiss_room_invitation(invitation_id uuid, new_status text default 'dismissed')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare actor uuid := auth.uid();
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'Authentication required' using errcode = '42501'; end if;
  if new_status not in ('accepted', 'dismissed') then raise exception 'Invalid status'; end if;
  update ngame_private.room_invitations set status = new_status where id = dismiss_room_invitation.invitation_id and to_user_id = actor;
  update ngame_private.notifications n
  set is_read = true,
      meta = n.meta || jsonb_build_object('invitation_status', new_status)
  where n.user_id = actor and n.type = 'room_invite' and (n.meta->>'invitation_id') = dismiss_room_invitation.invitation_id::text;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.respond_room_invitation(invitation_id uuid, decision text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  inv ngame_private.room_invitations;
  room_row ngame_private.rooms;
  member_count integer;
  instant timestamptz := clock_timestamp();
  active_other_room uuid;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if decision not in ('accept', 'decline') then
    raise exception 'Invalid decision';
  end if;

  select * into inv from ngame_private.room_invitations i
  where i.id = respond_room_invitation.invitation_id and i.to_user_id = actor for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'expired', 'message', 'Invitation not found or expired.');
  end if;

  if decision = 'decline' then
    update ngame_private.room_invitations set status = 'dismissed' where id = inv.id;
    update ngame_private.notifications n
    set is_read = true, meta = n.meta || jsonb_build_object('invitation_status', 'dismissed')
    where n.user_id = actor and n.type = 'room_invite' and (n.meta->>'invitation_id') = inv.id::text;
    return jsonb_build_object('ok', true, 'decision', 'declined');
  end if;

  select * into room_row from ngame_private.rooms r where r.id = inv.room_id and r.expires_at > instant for update;
  if not found then
    update ngame_private.room_invitations set status = 'dismissed' where id = inv.id;
    update ngame_private.notifications n
    set is_read = true, meta = n.meta || jsonb_build_object('invitation_status', 'expired')
    where n.user_id = actor and n.type = 'room_invite' and (n.meta->>'invitation_id') = inv.id::text;
    return jsonb_build_object('ok', false, 'error', 'room_closed', 'message', 'This room has closed or expired.');
  end if;

  select m.room_id into active_other_room
  from ngame_private.match_seats s
  join ngame_private.matches m on m.id = s.match_id
  where s.user_id = actor and s.active and m.phase <> 'ended' and m.room_id <> room_row.id
  limit 1;
  if active_other_room is not null then
    return jsonb_build_object('ok', false, 'error', 'active_match_conflict', 'message', 'Finish or leave your active match before joining another room.');
  end if;

  select count(*) into member_count from ngame_private.room_members rm where rm.room_id = room_row.id;
  if member_count >= 12 and not exists (select 1 from ngame_private.room_members rm where rm.room_id = room_row.id and rm.user_id = actor) then
    return jsonb_build_object('ok', false, 'error', 'room_full', 'message', 'This waiting room already has 12 / 12 players.');
  end if;

  insert into ngame_private.room_members(room_id, user_id, last_seen)
  values (room_row.id, actor, instant)
  on conflict (room_id, user_id) do update set last_seen = instant;

  update ngame_private.room_invitations set status = 'accepted' where id = inv.id;
  update ngame_private.notifications n
  set is_read = true, meta = n.meta || jsonb_build_object('invitation_status', 'accepted')
  where n.user_id = actor and n.type = 'room_invite' and (n.meta->>'invitation_id') = inv.id::text;

  return jsonb_build_object('ok', true, 'decision', 'accepted', 'room_id', room_row.id, 'code', room_row.code);
end $$;

create or replace function public.get_my_notifications()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  unread integer;
  items jsonb;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  -- One-time platform welcome/feature update notification for new Mix & Match features
  if not exists (
    select 1 from ngame_private.notifications n
    where n.user_id = actor and n.type = 'platform_update' and (n.meta->>'tag') = 'v2-l1-glidewrite'
  ) then
    insert into ngame_private.notifications(user_id, type, title, body, link_view, meta)
    values (
      actor,
      'platform_update',
      'New on NGame: Level 1 & GlideWrite',
      'Single-character Level 1 puzzles, Hindi virtual keyboard, and GlideWrite handwriting are ready.',
      'details',
      jsonb_build_object('tag', 'v2-l1-glidewrite')
    );
  end if;

  select count(*)::integer into unread from ngame_private.notifications n where n.user_id = actor and not n.is_read;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', n.id,
    'type', n.type,
    'title', n.title,
    'body', n.body,
    'link_view', n.link_view,
    'is_read', n.is_read,
    'created_at', n.created_at,
    'meta', n.meta || case
      when n.type = 'room_invite' and (n.meta ? 'invitation_id') then jsonb_build_object(
        'invitation_status', coalesce((
          select case when r.id is null or r.expires_at <= clock_timestamp() then 'expired' else ri.status end
          from ngame_private.room_invitations ri
          left join ngame_private.rooms r on r.id = ri.room_id
          where ri.id = (n.meta->>'invitation_id')::uuid
        ), 'expired')
      )
      else '{}'::jsonb
    end
  ) order by n.created_at desc), '[]'::jsonb)
  into items
  from (
    select * from ngame_private.notifications n2
    where n2.user_id = actor
    order by n2.created_at desc
    limit 30
  ) n;

  return jsonb_build_object('unread_count', unread, 'items', items);
end $$;

create or replace function public.mark_notification_read(notification_id uuid)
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
  update ngame_private.notifications n
  set is_read = true
  where n.id = mark_notification_read.notification_id and n.user_id = actor;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.mark_all_notifications_read()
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
  update ngame_private.notifications n set is_read = true where n.user_id = actor and not n.is_read;
  return jsonb_build_object('ok', true);
end $$;

-- 10. Match lifecycle RPCs: L1 validation, filled cell checks, live activity logging, result notifications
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

create or replace function ngame_private.update_match_settings(match_id uuid, settings jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
  target_screens integer;
  min_filled integer;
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

  if (req_level is not null and req_level not between 1 and 10)
     or (req_lang is not null and req_lang not in ('en', 'es', 'hi', 'ko'))
     or (req_screens is not null and req_screens not between 2 and 10)
     or req_pmode not in ('auto', 'manual')
     or req_pint not between 1 and 50 then
    raise exception 'Invalid settings';
  end if;

  target_lang := coalesce(req_lang, game.next_language, game.language);
  target_level := coalesce(req_level, game.next_level, game.current_level);
  target_screens := coalesce(req_screens, game.next_screen_count, game.screen_count);

  if not exists (
    select 1 from ngame_private.word_assets w
    where w.language = target_lang and w.level = target_level and not w.disabled
      and not exists (select 1 from ngame_private.match_used_words u where u.match_id = game.id and u.word_id = w.id)
  ) then
    raise exception 'No unused words available for that language and level';
  end if;

  if not game.overlap_enabled then
    select coalesce(min(ngame_private.mask_filled_count(w.mask)), 0) into min_filled
    from ngame_private.word_assets w
    where w.language = target_lang and w.level = target_level and not w.disabled
      and not exists (select 1 from ngame_private.match_used_words u where u.match_id = game.id and u.word_id = w.id);
    if min_filled < target_screens then
      raise exception 'Fragment count exceeds available filled cells for that level without overlap';
    end if;
  end if;

  update ngame_private.matches set
    next_level = coalesce(req_level, next_level),
    next_language = coalesce(req_lang, next_language),
    next_screen_count = coalesce(req_screens, next_screen_count),
    progression_mode = req_pmode,
    progression_interval = req_pint,
    progression_counter = case when req_level is not null and req_level <> current_level then 0 else progression_counter end
  where id = game.id;

  return jsonb_build_object('ok', true);
end $$;

create or replace function ngame_private.prepare_match_word(game_id uuid, announce_level boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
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
  idx integer := 0;
  fragments jsonb := '[]'::jsonb;
  empty_row jsonb;
  empty_grid jsonb;
  instant timestamptz := clock_timestamp();
  round_start timestamptz;
  round_num integer;
begin
  select * into game from ngame_private.matches where id = game_id for update;
  target_lang := coalesce(game.next_language, game.language);
  target_level := coalesce(game.next_level, game.current_level, game.start_level);
  target_screens := coalesce(game.next_screen_count, game.screen_count);
  round_num := game.completed_words + 1;

  select w.* into word
  from ngame_private.word_assets w
  where w.language = target_lang
    and w.level = target_level
    and not w.disabled
    and (game.overlap_enabled or ngame_private.mask_filled_count(w.mask) >= target_screens)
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
    tie_breaker = (game.phase = 'tie_breaker'),
    version = ngame_private.match_rounds.version + 1,
    answer_deadline = null,
    unsolved_deadline = excluded.unsolved_deadline;

  if announce_level and game.phase <> 'tie_breaker' then
    perform ngame_private.log_match_activity(
      game_id,
      'level_changed',
      null,
      'Level changed to Level ' || target_level || '.',
      null,
      round_num
    );
  end if;
end $$;

create or replace function ngame_private.game_action(match_id uuid, expected_version integer, action_type text, submitted_answer text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  actor_name text;
  front_name text;
  game ngame_private.matches;
  round_row ngame_private.match_rounds;
  front uuid;
  instant timestamptz := clock_timestamp();
  next_player uuid;
  round_num integer;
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

  round_num := game.completed_words + 1;
  select pn.username into actor_name from ngame_private.player_names pn where pn.user_id = actor;

  select q.user_id into front from ngame_private.answer_queue q where q.match_id = game.id order by q.sequence_id limit 1;
  if front is not null and round_row.answer_deadline <= instant then
    select pn.username into front_name from ngame_private.player_names pn where pn.user_id = front;
    delete from ngame_private.answer_queue q where q.match_id = game.id and q.user_id = front;
    update ngame_private.match_seats set cooldown_until = instant + interval '30 seconds' where match_seats.match_id = game.id and user_id = front;
    select q.user_id into next_player from ngame_private.answer_queue q where q.match_id = game.id order by q.sequence_id limit 1;
    update ngame_private.match_rounds set
      answer_deadline = case when next_player is null then null else instant + make_interval(secs => game.answer_seconds) end,
      version = version + 1
    where match_rounds.match_id = game.id;
    perform ngame_private.log_match_activity(
      game.id, 'answer_timeout', front_name,
      coalesce(front_name, 'Player') || ' ran out of answer time.',
      '30-second cooldown', round_num
    );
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
    perform ngame_private.log_match_activity(
      game.id, 'raise_hand', actor_name,
      coalesce(actor_name, 'Player') || ' raised their hand.',
      null, round_num
    );
  elsif action_type = 'withdraw' then
    delete from ngame_private.answer_queue q where q.match_id = game.id and q.user_id = actor;
    if not found then return jsonb_build_object('error', 'not_queued'); end if;
    if front = actor then
      select q.user_id into next_player from ngame_private.answer_queue q where q.match_id = game.id order by q.sequence_id limit 1;
      update ngame_private.match_rounds set
        answer_deadline = case when next_player is null then null else instant + make_interval(secs => game.answer_seconds) end
      where match_rounds.match_id = game.id;
    end if;
    perform ngame_private.log_match_activity(
      game.id, 'withdraw_hand', actor_name,
      coalesce(actor_name, 'Player') || ' withdrew their hand.',
      null, round_num
    );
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
        perform ngame_private.emit_match_result_notifications(game.id, 'completed');
      else
        update ngame_private.match_seats set score = score + round_row.word_level where match_seats.match_id = game.id and user_id = actor;
        update ngame_private.matches set solved_words = solved_words + 1 where id = game.id;
      end if;
      delete from ngame_private.answer_queue q where q.match_id = game.id;
      update ngame_private.match_rounds set phase = 'revealed', answer_deadline = null, unsolved_deadline = null where match_rounds.match_id = game.id;
      perform ngame_private.log_match_activity(
        game.id, 'correct_answer', actor_name,
        coalesce(actor_name, 'Player') || ' answered correctly.',
        '+' || round_row.word_level || ' pts', round_num
      );
    else
      update ngame_private.match_seats set
        score = score - case when round_row.tie_breaker then 0 else 1 end,
        cooldown_until = instant + interval '30 seconds'
      where match_seats.match_id = game.id and user_id = actor;
      select q.user_id into next_player from ngame_private.answer_queue q where q.match_id = game.id order by q.sequence_id limit 1;
      update ngame_private.match_rounds set
        answer_deadline = case when next_player is null then null else instant + make_interval(secs => game.answer_seconds) end
      where match_rounds.match_id = game.id;
      -- Never store or broadcast submitted wrong text
      perform ngame_private.log_match_activity(
        game.id, 'wrong_answer', actor_name,
        coalesce(actor_name, 'Player') || '''s answer is incorrect.',
        '30-second cooldown', round_num
      );
    end if;
  elsif action_type = 'skip' and actor = game.host_id then
    delete from ngame_private.answer_queue q where q.match_id = game.id;
    update ngame_private.match_rounds set phase = 'revealed', answer_deadline = null, unsolved_deadline = null where match_rounds.match_id = game.id;
    if not round_row.tie_breaker then
      update ngame_private.matches set skipped_words = skipped_words + 1 where id = game.id;
    end if;
    perform ngame_private.log_match_activity(
      game.id, 'word_skipped', actor_name,
      'The host skipped this word.',
      null, round_num
    );
  else
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  update ngame_private.match_rounds set version = version + 1 where match_rounds.match_id = game.id;
  return jsonb_build_object('version', round_row.version + 1);
end $$;

create or replace function ngame_private.next_game_word(match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
      perform ngame_private.emit_match_result_notifications(game.id, 'completed');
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
      perform ngame_private.emit_match_result_notifications(game.id, 'completed');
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
      perform ngame_private.emit_match_result_notifications(game.id, 'completed');
      return jsonb_build_object('phase', 'ended');
    end if;
    perform ngame_private.prepare_match_word(game.id, false);
    return jsonb_build_object('phase', 'playing');
  end if;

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

  announce := (target_level is distinct from round_row.word_level);
  if not exists (
    select 1 from ngame_private.word_assets w
    where w.language = target_lang and w.level = target_level and not w.disabled
      and not exists (select 1 from ngame_private.match_used_words u where u.match_id = game.id and u.word_id = w.id)
  ) then
    select max(score) into best from ngame_private.match_seats where match_seats.match_id = game.id;
    select count(*) into tied from ngame_private.match_seats where match_seats.match_id = game.id and score = best;
    update ngame_private.matches set
      phase = 'ended',
      end_reason = 'completed',
      ended_at = instant,
      winner_id = case when tied = 1
        then (select user_id from ngame_private.match_seats where match_seats.match_id = game.id and score = best limit 1)
        else null end
    where id = game.id;
    update ngame_private.match_seats set active = false where match_seats.match_id = game.id;
    perform ngame_private.emit_match_result_notifications(game.id, 'completed');
    return jsonb_build_object('phase', 'ended');
  end if;

  perform ngame_private.prepare_match_word(game.id, announce);
  return jsonb_build_object('phase', case when announce then 'level_announce' else 'playing' end);
end $$;

create or replace function ngame_private.sweep_match(target_match uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  game ngame_private.matches;
  room_id_value uuid;
  instant timestamptz := clock_timestamp();
  latest_seen timestamptz;
  replacement uuid;
  replacement_name text;
  front_name text;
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
    perform ngame_private.emit_match_result_notifications(game.id, 'completed_time_limit');
    return;
  end if;

  if latest_seen <= instant - interval '5 minutes' then
    update ngame_private.matches set phase = 'ended', end_reason = 'abandoned', ended_at = instant where id = game.id;
    delete from ngame_private.answer_queue where match_id = game.id;
    update ngame_private.match_seats set active = false where match_id = game.id;
    perform ngame_private.emit_match_result_notifications(game.id, 'abandoned');
    return;
  end if;

  update ngame_private.match_seats
  set active = false
  where match_id = game.id and active and last_seen <= instant - interval '60 seconds';

  if not exists (select 1 from ngame_private.match_seats where match_id = game.id and user_id = game.host_id and active) then
    select s.user_id into replacement
    from ngame_private.match_seats s
    join ngame_private.room_members rm on rm.room_id = game.room_id and rm.user_id = s.user_id
    where s.match_id = game.id and s.active
    order by rm.joined_at, s.user_id limit 1;
    if replacement is not null then
      update ngame_private.matches set host_id = replacement where id = game.id;
      update ngame_private.rooms set host_id = replacement where id = game.room_id;
      select pn.username into replacement_name from ngame_private.player_names pn where pn.user_id = replacement;
      perform ngame_private.log_match_activity(
        game.id, 'host_transferred', replacement_name,
        coalesce(replacement_name, 'Player') || ' is now the host.',
        null, game.completed_words + 1
      );
    end if;
  end if;

  select * into round_row from ngame_private.match_rounds r where r.match_id = game.id for update;
  if not found or round_row.phase <> 'playing' then return; end if;

  if round_row.unsolved_deadline is not null and round_row.unsolved_deadline <= instant then
    delete from ngame_private.answer_queue q where q.match_id = game.id;
    update ngame_private.match_rounds
    set phase = 'revealed', answer_deadline = null, unsolved_deadline = null, version = version + 1
    where match_id = game.id;
    update ngame_private.matches set skipped_words = skipped_words + 1 where id = game.id;
    perform ngame_private.log_match_activity(
      game.id, 'word_skipped', null,
      'Word timer expired — word skipped.',
      null, game.completed_words + 1
    );
    return;
  end if;

  select q.user_id into front from ngame_private.answer_queue q where q.match_id = game.id order by q.sequence_id limit 1;
  if front is not null and (round_row.answer_deadline <= instant or not exists
      (select 1 from ngame_private.match_seats s where s.match_id = game.id and s.user_id = front and s.active)) then
    select pn.username into front_name from ngame_private.player_names pn where pn.user_id = front;
    delete from ngame_private.answer_queue q where q.match_id = game.id and q.user_id = front;
    update ngame_private.match_seats set cooldown_until = instant + interval '30 seconds' where match_id = game.id and user_id = front;
    select q.user_id into next_player from ngame_private.answer_queue q where q.match_id = game.id order by q.sequence_id limit 1;
    update ngame_private.match_rounds set
      version = version + 1,
      answer_deadline = case when next_player is null then null else instant + make_interval(secs => game.answer_seconds) end
    where match_id = game.id;
    perform ngame_private.log_match_activity(
      game.id, 'answer_timeout', front_name,
      coalesce(front_name, 'Player') || ' ran out of answer time.',
      '30-second cooldown', game.completed_words + 1
    );
  end if;
end $$;

create or replace function ngame_private.touch_match_seat(target_match uuid, transfer boolean default false)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  sid uuid;
  seat ngame_private.match_seats;
  game ngame_private.matches;
  round_row ngame_private.match_rounds;
  instant timestamptz := clock_timestamp();
  needs_sweep boolean := false;
  actor_name text;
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

  if transfer and seat.session_id is distinct from sid then
    select pn.username into actor_name from ngame_private.player_names pn where pn.user_id = actor;
    perform ngame_private.log_match_activity(
      game.id, 'reconnected', actor_name,
      coalesce(actor_name, 'Player') || ' reconnected.',
      null, game.completed_words + 1
    );
  end if;

  if seat.session_id is distinct from sid or seat.last_seen <= instant - interval '10 seconds' then
    update ngame_private.match_seats set session_id = sid, last_seen = instant
    where match_id = target_match and user_id = actor;
  end if;
  return 'ok';
end $$;

create or replace function ngame_private.get_game_round(match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  game ngame_private.matches;
  round_row ngame_private.match_rounds;
  instant timestamptz := clock_timestamp();
  slide integer;
  players jsonb;
  queue jsonb;
  available_levels jsonb;
  activity jsonb;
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

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id,
    'event_type', a.event_type,
    'actor_username', a.actor_username,
    'message', a.message,
    'detail', a.detail,
    'round_number', a.round_number,
    'created_at', a.created_at
  ) order by a.id desc), '[]'::jsonb)
  into activity
  from (
    select ma.* from ngame_private.match_activity ma
    where ma.match_id = game.id
    order by ma.id desc
    limit 25
  ) a;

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
    'activity', activity,
    'answer_deadline', round_row.answer_deadline,
    'unsolved_deadline', round_row.unsolved_deadline,
    'tie_breaker', round_row.tie_breaker,
    'is_host', game.host_id = actor,
    'winner', (select username from ngame_private.player_names where user_id = game.winner_id)
  );
  if round_row.phase = 'revealed' then
    payload := payload || jsonb_build_object('fragments', round_row.fragments);
  end if;
  return payload;
end $$;

create or replace function ngame_private.end_game_match(match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare actor uuid := auth.uid(); game ngame_private.matches; instant timestamptz := clock_timestamp();
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'Forbidden' using errcode = '42501'; end if;
  select * into game from ngame_private.matches m where m.id = end_game_match.match_id for update;
  if not found or game.host_id <> actor or not exists (select 1 from ngame_private.match_seats s where s.match_id = game.id and s.user_id = actor) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if game.phase <> 'ended' then
    update ngame_private.matches m set phase = 'ended', end_reason = 'ended_early', ended_at = instant where m.id = game.id;
    delete from ngame_private.answer_queue q where q.match_id = game.id;
    update ngame_private.match_seats s set active = false where s.match_id = game.id;
    perform ngame_private.emit_match_result_notifications(game.id, 'ended_early');
  end if;
  return jsonb_build_object('match_id', game.id, 'phase', 'ended', 'end_reason', 'ended_early');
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
  if not found then return jsonb_build_object('error', 'unavailable'); end if;
  delete from ngame_private.answer_queue q where q.match_id = admin_end_match.match_id;
  update ngame_private.match_seats s set active = false where s.match_id = admin_end_match.match_id;
  insert into ngame_private.admin_audit_logs(admin_id, action, target_id) values (actor, 'end_match', admin_end_match.match_id::text);
  perform ngame_private.emit_match_result_notifications(admin_end_match.match_id, 'admin_ended');
  return jsonb_build_object('ok', true);
end $$;

-- Grants for new public RPCs only
revoke all on function
  public.get_my_rooms(),
  public.kick_room_member(uuid, text),
  public.get_my_notifications(),
  public.mark_notification_read(uuid),
  public.mark_all_notifications_read(),
  public.respond_room_invitation(uuid, text)
from public, anon, authenticated;

grant execute on function
  public.get_my_rooms(),
  public.kick_room_member(uuid, text),
  public.get_my_notifications(),
  public.mark_notification_read(uuid),
  public.mark_all_notifications_read(),
  public.respond_room_invitation(uuid, text)
to authenticated;
