-- Gameplay functions remain ungranted while lifecycle is tested.
alter table ngame_private.match_seats add column last_seen timestamptz not null default clock_timestamp();
alter table ngame_private.match_seats add column session_id uuid;
alter table ngame_private.matches add column end_reason text;
alter table ngame_private.room_members add column last_seen timestamptz not null default clock_timestamp();

create or replace function ngame_private.get_game_room(room_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); result jsonb; instant timestamptz := clock_timestamp();
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) or not exists
    (select 1 from ngame_private.room_members m where m.room_id=get_game_room.room_id and m.user_id=actor) then
    raise exception 'Room unavailable' using errcode='42501';
  end if;
  update ngame_private.room_members m set last_seen=instant where m.room_id=get_game_room.room_id and m.user_id=actor;
  select jsonb_build_object('id',r.id,'code',r.code,'host_id',r.host_id,
    'members',coalesce((select jsonb_agg(jsonb_build_object('username',n.username,'is_host',m.user_id=r.host_id,'is_online',m.last_seen>instant-interval '60 seconds') order by m.joined_at,m.user_id)
      from ngame_private.room_members m join ngame_private.player_names n on n.user_id=m.user_id where m.room_id=r.id),'[]'::jsonb))
    into result from ngame_private.rooms r where r.id=get_game_room.room_id and r.expires_at>instant;
  if result is null then raise exception 'Room unavailable'; end if;
  return result;
end $$;

create or replace function public.start_game_match(room_id uuid, settings jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid:=auth.uid(); room ngame_private.rooms; match_id uuid; total integer; instant timestamptz:=clock_timestamp();
  wc integer; lvl integer; sc integer; sd integer; ad integer; lang text;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean,false) then raise exception 'Forbidden' using errcode='42501'; end if;
  select * into room from ngame_private.rooms r where r.id=start_game_match.room_id and r.expires_at>instant for update;
  instant:=clock_timestamp();
  if not found or room.host_id<>actor or not exists (select 1 from ngame_private.room_members m join ngame_private.player_names n on n.user_id=m.user_id where m.room_id=room.id and m.user_id=actor and m.last_seen>instant-interval '60 seconds') then raise exception 'Forbidden' using errcode='42501'; end if;
  if settings is null or jsonb_typeof(settings)<>'object' then raise exception 'Invalid settings'; end if;
  begin
    wc:=coalesce((settings->>'word_count')::integer,10); lvl:=coalesce((settings->>'level')::integer,2);
    sc:=coalesce((settings->>'screen_count')::integer,5); sd:=coalesce((settings->>'screen_seconds')::integer,2);
    ad:=coalesce((settings->>'answer_seconds')::integer,15); lang:=coalesce(settings->>'language','en');
  exception when invalid_text_representation or numeric_value_out_of_range then raise exception 'Invalid settings'; end;
  if wc not between 1 and 50 or lvl not between 2 and 10 or sc not between 2 and 10 or sd not between 1 and 10 or ad not between 5 and 30 or lang not in ('en','es','hi','ko') then raise exception 'Invalid settings'; end if;
  select count(*) into total from ngame_private.room_members m join ngame_private.player_names n on n.user_id=m.user_id where m.room_id=room.id and m.last_seen>instant-interval '60 seconds';
  if total<2 then raise exception 'At least two connected players are required'; end if;
  select count(*) into total from ngame_private.word_assets w where w.language=lang and w.level=lvl;
  if total<wc+1 then raise exception 'Not enough reviewed words are available for these settings'; end if;
  insert into ngame_private.matches(room_id,host_id,word_count,start_level,screen_count,screen_seconds,answer_seconds,language,countdown_until)
    values(room.id,actor,wc,lvl,sc,sd,ad,lang,instant+interval '3 seconds') returning id into match_id;
  insert into ngame_private.match_seats(match_id,user_id)
    select match_id,m.user_id from ngame_private.room_members m join ngame_private.player_names n on n.user_id=m.user_id
    where m.room_id=room.id and m.last_seen>instant-interval '60 seconds' order by m.user_id;
  perform ngame_private.prepare_match_word(match_id);
  return jsonb_build_object('match_id',match_id,'countdown_until',(select countdown_until from ngame_private.matches where id=match_id));
end $$;
revoke all on function public.start_game_match(uuid,jsonb) from public, anon, authenticated;

create function ngame_private.sweep_match(target_match uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare game ngame_private.matches; room_id_value uuid; instant timestamptz := clock_timestamp(); latest_seen timestamptz; replacement uuid; best integer; front uuid; next_player uuid; deadline timestamptz;
begin
  select room_id into room_id_value from ngame_private.matches where id=target_match;
  if not found then return; end if;
  -- Room-before-match lock ordering matches the start/join transaction order.
  perform 1 from ngame_private.rooms where id=room_id_value for update;
  select * into game from ngame_private.matches where id=target_match for update;
  if game.phase='ended' then return; end if;
  select max(last_seen) into latest_seen from ngame_private.match_seats where match_id=game.id;
  if instant >= game.created_at + interval '2 hours' then
    select max(score) into best from ngame_private.match_seats where match_id=game.id;
    update ngame_private.matches set phase='ended',end_reason='completed_time_limit',winner_id=
      case when (select count(*) from ngame_private.match_seats where match_id=game.id and score=best)=1
      then (select user_id from ngame_private.match_seats where match_id=game.id and score=best) else null end where id=game.id;
    update ngame_private.match_seats set active=false where match_id=game.id;
    return;
  end if;
  if latest_seen <= instant - interval '5 minutes' then
    update ngame_private.matches set phase='ended',end_reason='abandoned' where id=game.id;
    update ngame_private.match_seats set active=false where match_id=game.id;
    return;
  end if;
  update ngame_private.match_seats set active=false where match_id=game.id and active and last_seen <= instant - interval '60 seconds';
  select q.user_id into front from ngame_private.answer_queue q where q.match_id=game.id order by q.sequence_id limit 1;
  select r.answer_deadline into deadline from ngame_private.match_rounds r where r.match_id=game.id and r.phase='playing' for update;
  if front is not null and (deadline <= instant or not exists
      (select 1 from ngame_private.match_seats s where s.match_id=game.id and s.user_id=front and s.active)) then
    delete from ngame_private.answer_queue q where q.match_id=game.id and q.user_id=front;
    update ngame_private.match_seats set cooldown_until=instant+interval '30 seconds' where match_id=game.id and user_id=front;
    select q.user_id into next_player from ngame_private.answer_queue q where q.match_id=game.id order by q.sequence_id limit 1;
    update ngame_private.match_rounds set version=version+1,
      answer_deadline=case when next_player is null then null else instant+make_interval(secs=>game.answer_seconds) end
      where match_id=game.id;
  end if;
  if not exists (select 1 from ngame_private.match_seats where match_id=game.id and user_id=game.host_id and active) then
    select s.user_id into replacement from ngame_private.match_seats s
      join ngame_private.room_members rm on rm.room_id=game.room_id and rm.user_id=s.user_id
      where s.match_id=game.id and s.active order by rm.joined_at,s.user_id limit 1;
    if replacement is not null then
      update ngame_private.matches set host_id=replacement where id=game.id;
      update ngame_private.rooms set host_id=replacement where id=game.room_id;
    end if;
  end if;
end $$;
revoke all on function ngame_private.sweep_match(uuid) from public, anon, authenticated;

-- Caller identity and session come only from the validated Auth JWT.
create function ngame_private.touch_match_seat(target_match uuid, transfer boolean default false) returns text
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); sid uuid; seat ngame_private.match_seats; instant timestamptz := clock_timestamp();
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean,false) then return 'forbidden'; end if;
  begin sid := (auth.jwt()->>'session_id')::uuid; exception when invalid_text_representation then return 'forbidden'; end;
  if sid is null then return 'forbidden'; end if;
  if not exists (select 1 from ngame_private.match_seats s where s.match_id=target_match and s.user_id=actor) then return 'forbidden'; end if;
  perform ngame_private.sweep_match(target_match);
  perform 1 from ngame_private.matches m where m.id=target_match and m.phase<>'ended' for update;
  if not found then return 'unavailable'; end if;
  select * into seat from ngame_private.match_seats s where s.match_id=target_match and s.user_id=actor for update;
  if not found or not seat.active then return 'seat_expired'; end if;
  if seat.last_seen <= instant - interval '60 seconds' then
    update ngame_private.match_seats set active=false where match_id=target_match and user_id=actor;
    return 'seat_expired';
  end if;
  if seat.session_id is not null and seat.session_id <> sid and not transfer then return 'seat_in_use'; end if;
  update ngame_private.match_seats set session_id=sid, last_seen=instant where match_id=target_match and user_id=actor;
  return 'ok';
end $$;
revoke all on function ngame_private.touch_match_seat(uuid,boolean) from public, anon, authenticated;

alter function public.get_game_round(uuid) set schema ngame_private;
alter function public.game_action(uuid,integer,text,text) set schema ngame_private;
alter function public.next_game_word(uuid) set schema ngame_private;
alter function public.end_game_match(uuid) set schema ngame_private;
revoke all on function ngame_private.get_game_round(uuid) from public, anon, authenticated;
revoke all on function ngame_private.game_action(uuid,integer,text,text) from public, anon, authenticated;
revoke all on function ngame_private.next_game_word(uuid) from public, anon, authenticated;
revoke all on function ngame_private.end_game_match(uuid) from public, anon, authenticated;

create function public.get_game_round(match_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare result text; view_state jsonb;
begin
  -- Completed results remain visible to match participants after their active
  -- playing seat has been released; the private function checks membership.
  if exists (select 1 from ngame_private.matches m where m.id=match_id and m.phase='ended') then
    return ngame_private.get_game_round(match_id);
  end if;
  result := ngame_private.touch_match_seat(match_id, false);
  if result <> 'ok' then return jsonb_build_object('error',result); end if;
  view_state := ngame_private.get_game_round(match_id);
  return view_state || jsonb_build_object('is_host',(select host_id=auth.uid() from ngame_private.matches where id=match_id));
end $$;

create function public.game_action(match_id uuid, expected_version integer, action_type text, submitted_answer text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare result text;
begin
  result := ngame_private.touch_match_seat(match_id, false);
  if result <> 'ok' then return jsonb_build_object('error',result); end if;
  return ngame_private.game_action(match_id, expected_version, action_type, submitted_answer);
end $$;

create function public.transfer_game_seat(match_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare result text;
begin
  result := ngame_private.touch_match_seat(match_id, true);
  if result <> 'ok' then return jsonb_build_object('error',result); end if;
  return jsonb_build_object('ok',true);
end $$;
create function public.next_game_word(match_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare result text;
begin
  result := ngame_private.touch_match_seat(match_id, false);
  if result <> 'ok' then return jsonb_build_object('error',result); end if;
  return ngame_private.next_game_word(match_id);
end $$;
create function public.end_game_match(match_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare result text;
begin
  result := ngame_private.touch_match_seat(match_id, false);
  if result <> 'ok' then return jsonb_build_object('error',result); end if;
  return ngame_private.end_game_match(match_id);
end $$;
revoke all on function public.get_game_round(uuid) from public, anon, authenticated;
revoke all on function public.game_action(uuid,integer,text,text) from public, anon, authenticated;
revoke all on function public.transfer_game_seat(uuid) from public, anon, authenticated;
revoke all on function public.next_game_word(uuid) from public, anon, authenticated;
revoke all on function public.end_game_match(uuid) from public, anon, authenticated;
