-- The enclosing transaction creates only test data and must be rolled back.
do $$
declare alice uuid:=gen_random_uuid(); bob uuid:=gen_random_uuid(); first_session uuid:=gen_random_uuid(); second_session uuid:=gen_random_uuid(); bob_session uuid:=gen_random_uuid(); room jsonb; game jsonb; mid uuid; state jsonb; rejected boolean:=false;
begin
  insert into auth.users(id) values (alice),(bob);
  insert into ngame_private.local_match_testers(user_id) values (alice),(bob);
  insert into ngame_private.word_assets(language,level,answer,meaning,example,mask) values
    ('en',2,'AT','A preposition.','At home.','[[true,true,true],[true,true,true]]'),
    ('en',2,'IN','A preposition.','In town.','[[true,true,true],[true,true,true]]')
  on conflict (language, answer) do nothing;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',alice,'role','authenticated','session_id',first_session)::text,true);
  perform set_config('request.jwt.claim.sub',alice::text,true); perform public.claim_username('SeatTestAlice'); room:=public.create_game_room();
  perform set_config('request.jwt.claims',jsonb_build_object('sub',bob,'role','authenticated','session_id',bob_session)::text,true);
  perform set_config('request.jwt.claim.sub',bob::text,true); perform public.claim_username('SeatTestBob'); perform public.join_game_room(room->>'code');
  update ngame_private.room_members set last_seen=clock_timestamp()-interval '61 seconds' where room_id=(room->>'id')::uuid and user_id=bob;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',alice,'role','authenticated','session_id',first_session)::text,true);
  perform set_config('request.jwt.claim.sub',alice::text,true);
  begin perform public.start_game_match((room->>'id')::uuid,'{"word_count":1}'); exception when others then rejected:=sqlerrm like '%two connected players%'; end;
  if not rejected then raise exception 'offline player counted'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',bob,'role','authenticated','session_id',bob_session)::text,true);
  perform set_config('request.jwt.claim.sub',bob::text,true); perform public.get_game_room((room->>'id')::uuid);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',alice,'role','authenticated','session_id',first_session)::text,true);
  perform set_config('request.jwt.claim.sub',alice::text,true); game:=public.start_game_match((room->>'id')::uuid,'{"word_count":1}'); mid:=(game->>'match_id')::uuid;
  update ngame_private.matches set countdown_until=clock_timestamp()-interval '1 second' where id=mid;
  state:=public.get_game_round(mid);
  if state ? 'error' then raise exception 'first session failed'; end if;
  insert into ngame_private.answer_queue(match_id,user_id) values (mid,alice),(mid,bob);
  update ngame_private.match_rounds set answer_deadline=clock_timestamp()-interval '1 second' where match_id=mid;
  perform ngame_private.sweep_match(mid);
  if (select score from ngame_private.match_seats where match_id=mid and user_id=alice)<>0 then raise exception 'timeout deducted points'; end if;
  if (select user_id from ngame_private.answer_queue where match_id=mid order by sequence_id limit 1)<>bob then raise exception 'queue did not advance'; end if;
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
  if (select host_id from ngame_private.matches where id=mid)<>bob then raise exception 'host did not transfer'; end if;
  if (select host_id from ngame_private.rooms where id=(room->>'id')::uuid)<>bob then raise exception 'room host did not transfer'; end if;
  update ngame_private.matches set created_at=clock_timestamp()-interval '2 hours 1 second' where id=mid;
  perform ngame_private.sweep_match(mid);
  if (select end_reason from ngame_private.matches where id=mid)<>'completed_time_limit' then raise exception 'two-hour completion missing'; end if;
  if (select score from ngame_private.match_seats where match_id=mid and user_id=alice)<>7 then raise exception 'score changed on completion'; end if;
  state:=public.get_game_round(mid);
  if state->>'phase'<>'ended' then raise exception 'completed results inaccessible'; end if;
end $$;
