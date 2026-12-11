-- The enclosing transaction creates only test data and must be rolled back.
do $$
declare alice uuid:=gen_random_uuid(); bob uuid:=gen_random_uuid(); first_session uuid:=gen_random_uuid(); second_session uuid:=gen_random_uuid(); room jsonb; game jsonb; mid uuid; state jsonb;
begin
  insert into auth.users(id) values (alice),(bob);
  perform set_config('request.jwt.claim.sub',alice::text,true); perform public.claim_username('SeatTestAlice'); room:=public.create_game_room();
  perform set_config('request.jwt.claim.sub',bob::text,true); perform public.claim_username('SeatTestBob'); perform public.join_game_room(room->>'code');
  perform set_config('request.jwt.claim.sub',alice::text,true); game:=public.start_game_match((room->>'id')::uuid,'{"word_count":1}'); mid:=(game->>'match_id')::uuid;
  update ngame_private.matches set countdown_until=clock_timestamp()-interval '1 second' where id=mid;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',alice,'role','authenticated','session_id',first_session)::text,true);
  state:=public.get_game_round(mid);
  if state ? 'error' then raise exception 'first session failed'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',alice,'role','authenticated','session_id',second_session)::text,true);
  if public.get_game_round(mid)->>'error'<>'seat_in_use' then raise exception 'second device was not blocked'; end if;
  if (public.transfer_game_seat(mid)->>'ok')::boolean is not true then raise exception 'transfer failed'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',alice,'role','authenticated','session_id',first_session)::text,true);
  if public.game_action(mid,0,'raise',null)->>'error'<>'seat_in_use' then raise exception 'old session was not revoked'; end if;
  if public.end_game_match(mid)->>'error'<>'seat_in_use' then raise exception 'old session retained host control'; end if;
  update ngame_private.match_seats set last_seen=clock_timestamp()-interval '61 seconds',score=7 where match_id=mid and user_id=alice;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',alice,'role','authenticated','session_id',second_session)::text,true);
  if public.get_game_round(mid)->>'error'<>'seat_expired' then raise exception 'expired seat restored'; end if;
  if (select score from ngame_private.match_seats where match_id=mid and user_id=alice)<>7 then raise exception 'partial score changed'; end if;
end $$;
