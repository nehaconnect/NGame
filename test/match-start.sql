-- Run inside a rolled-back transaction after 20261212010000_match_lifecycle_and_features.sql.
do $$
declare
  alice uuid := gen_random_uuid(); bob uuid := gen_random_uuid(); outsider uuid := gen_random_uuid();
  sa uuid := gen_random_uuid(); sb uuid := gen_random_uuid(); so uuid := gen_random_uuid();
  room jsonb; second_room jsonb; result jsonb; denied boolean := false; minimum_failed boolean := false;
begin
  insert into ngame_private.word_assets(language,level,answer,meaning,example,mask) values
    ('en',2,'AT','A preposition.','At home.','[[true,true,true],[true,true,true]]'),
    ('en',2,'IN','A preposition.','In town.','[[true,true,true],[true,true,true]]')
  on conflict (language, answer) do nothing;
  insert into auth.users(id) values (alice), (bob), (outsider);
  insert into ngame_private.local_match_testers(user_id) values (alice), (bob), (outsider);

  perform set_config('request.jwt.claims', jsonb_build_object('sub', alice, 'session_id', sa, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', alice::text, true);
  perform public.claim_username('StartAlice'); room := public.create_game_room();
  begin perform public.start_game_match((room->>'id')::uuid,'{}'); exception when others then minimum_failed := true; end;
  if not minimum_failed then raise exception 'one player match allowed'; end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', bob, 'session_id', sb, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', bob::text, true);
  perform public.claim_username('StartBob'); perform public.join_game_room(room->>'code');
  begin perform public.start_game_match((room->>'id')::uuid,'{}'); exception when insufficient_privilege then denied := true; end;
  if not denied then raise exception 'nonhost started match'; end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', alice, 'session_id', sa, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', alice::text, true);
  result := public.start_game_match((room->>'id')::uuid,'{"word_count":1}');
  if (result->>'countdown_until')::timestamptz < now() + interval '2 seconds' then raise exception 'countdown too short'; end if;
  if (select count(*) from ngame_private.match_seats where match_id = (result->>'match_id')::uuid) <> 2 then raise exception 'participant snapshot wrong'; end if;
  if public.get_room_match((room->>'id')::uuid)->>'match_id' <> result->>'match_id' then raise exception 'host cannot find match'; end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', outsider, 'session_id', so, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', outsider::text, true);
  denied := false;
  begin perform public.get_room_match((room->>'id')::uuid); exception when insufficient_privilege then denied := true; end;
  if not denied then raise exception 'outsider discovered match'; end if;

  perform public.claim_username('StartOutsider'); perform public.join_game_room(room->>'code');
  if public.get_room_match((room->>'id')::uuid)->>'state' <> 'late_joiner' then raise exception 'late joiner included in match'; end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', bob, 'session_id', sb, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', bob::text, true);
  second_room := public.create_game_room();
  perform set_config('request.jwt.claims', jsonb_build_object('sub', outsider, 'session_id', so, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', outsider::text, true);
  perform public.join_game_room(second_room->>'code');

  perform set_config('request.jwt.claims', jsonb_build_object('sub', bob, 'session_id', sb, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', bob::text, true);
  denied := false;
  begin perform public.start_game_match((second_room->>'id')::uuid,'{"word_count":1}'); exception when unique_violation then denied := true; end;
  if not denied then raise exception 'second active seat allowed'; end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', outsider, 'session_id', so, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', outsider::text, true);
  denied := false;
  begin perform public.get_game_match((result->>'match_id')::uuid); exception when insufficient_privilege then denied := true; end;
  if not denied then raise exception 'outsider viewed match'; end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', bob, 'session_id', sb, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', bob::text, true);
  denied := false;
  begin perform public.end_game_match((result->>'match_id')::uuid); exception when insufficient_privilege then denied := true; end;
  if not denied then raise exception 'nonhost ended match'; end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', alice, 'session_id', sa, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', alice::text, true);
  perform public.end_game_match((result->>'match_id')::uuid);
  if (select end_reason from ngame_private.matches where id = (result->>'match_id')::uuid) <> 'ended_early' then raise exception 'early end reason missing'; end if;
  if exists (select 1 from ngame_private.match_seats where match_id=(result->>'match_id')::uuid and active) then raise exception 'seats not released'; end if;
end $$;
