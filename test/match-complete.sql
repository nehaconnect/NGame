-- Test-only accounts, rooms, word assets and queues are rolled back.
do $$
declare
  alice uuid:=gen_random_uuid(); bob uuid:=gen_random_uuid();
  sa uuid:=gen_random_uuid(); sb uuid:=gen_random_uuid();
  room jsonb; game jsonb; mid uuid; tie_answer text; v integer;
begin
  insert into auth.users(id) values (alice),(bob);
  insert into ngame_private.local_match_testers(user_id) values (alice),(bob);
  insert into ngame_private.word_assets(language,level,answer,meaning,example,mask) values
    ('en',2,'AT','A preposition.','At home.','[[true,true,true],[true,true,true]]'),
    ('en',2,'IN','A preposition.','In town.','[[true,true,true],[true,true,true]]')
  on conflict (language, answer) do nothing;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', alice, 'session_id', sa, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', alice::text, true);
  perform public.claim_username('FinishAlice'); room:=public.create_game_room();

  perform set_config('request.jwt.claims', jsonb_build_object('sub', bob, 'session_id', sb, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', bob::text, true);
  perform public.claim_username('FinishBob'); perform public.join_game_room(room->>'code');

  perform set_config('request.jwt.claims', jsonb_build_object('sub', alice, 'session_id', sa, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', alice::text, true);
  game:=public.start_game_match((room->>'id')::uuid,'{"word_count":1}'); mid:=(game->>'match_id')::uuid;
  update ngame_private.matches set countdown_until=clock_timestamp()-interval '1 second' where id=mid;
  perform public.game_action(mid,0,'skip',null);
  perform public.next_game_word(mid);
  if (select phase from ngame_private.matches where id=mid) <> 'tie_breaker' then raise exception 'tie breaker missing'; end if;
  select r.answer,r.version into tie_answer,v from ngame_private.match_rounds r where r.match_id=mid;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', bob, 'session_id', sb, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', bob::text, true);
  perform public.game_action(mid,v,'raise',null);
  perform public.game_action(mid,v+1,'answer',tie_answer);
  if (select phase from ngame_private.matches where id=mid) <> 'ended' then raise exception 'match did not end'; end if;
  if (select end_reason from ngame_private.matches where id=mid) <> 'completed' then raise exception 'end reason incorrect'; end if;
  if (select winner_id from ngame_private.matches where id=mid) <> bob then raise exception 'tie winner incorrect'; end if;
  if exists(select 1 from ngame_private.match_seats where match_id=mid and score<>0) then raise exception 'tie changed original scores'; end if;
  if exists(select 1 from ngame_private.match_seats where match_id=mid and active) then raise exception 'seat not released'; end if;
end $$;
