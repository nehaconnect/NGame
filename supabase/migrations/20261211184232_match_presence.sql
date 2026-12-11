-- Draft: gameplay functions remain ungranted while lifecycle is tested.
alter table ngame_private.match_seats add column last_seen timestamptz not null default clock_timestamp();
alter table ngame_private.match_seats add column session_id uuid;
alter table ngame_private.matches add column end_reason text;

-- Caller identity and session come only from the validated Auth JWT.
create function ngame_private.touch_match_seat(target_match uuid, transfer boolean default false) returns text
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); sid uuid; seat ngame_private.match_seats; instant timestamptz := clock_timestamp();
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean,false) then return 'forbidden'; end if;
  begin sid := (auth.jwt()->>'session_id')::uuid; exception when invalid_text_representation then return 'forbidden'; end;
  if sid is null then return 'forbidden'; end if;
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
declare result text;
begin
  result := ngame_private.touch_match_seat(match_id, false);
  if result <> 'ok' then return jsonb_build_object('error',result); end if;
  return ngame_private.get_game_round(match_id);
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
