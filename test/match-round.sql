-- Run inside a rolled-back transaction after 20261212010000_match_lifecycle_and_features.sql.
do $$
declare
  alice uuid := gen_random_uuid(); bob uuid := gen_random_uuid(); other uuid := gen_random_uuid();
  sa uuid := gen_random_uuid(); sb uuid := gen_random_uuid(); so uuid := gen_random_uuid();
  room jsonb; game jsonb; response jsonb;
begin
  insert into ngame_private.word_assets(language,level,answer,meaning,example,mask) values
    ('en',2,'AT','A preposition.','At home.','[[true,true,true],[true,true,true]]'),
    ('en',2,'IN','A preposition.','In town.','[[true,true,true],[true,true,true]]')
  on conflict (language, answer) do nothing;
  insert into auth.users(id) values (alice),(bob),(other);
  insert into ngame_private.local_match_testers(user_id) values (alice),(bob),(other);

  perform set_config('request.jwt.claims', jsonb_build_object('sub', alice, 'session_id', sa, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', alice::text, true);
  perform public.claim_username('RoundAlice'); room := public.create_game_room();

  perform set_config('request.jwt.claims', jsonb_build_object('sub', bob, 'session_id', sb, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', bob::text, true);
  perform public.claim_username('RoundBob'); perform public.join_game_room(room->>'code');

  perform set_config('request.jwt.claims', jsonb_build_object('sub', alice, 'session_id', sa, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', alice::text, true);
  game := public.start_game_match((room->>'id')::uuid,'{"word_count":1}');
  update ngame_private.matches set countdown_until = clock_timestamp() - interval '1 second' where id = (game->>'match_id')::uuid;
  update ngame_private.match_rounds set answer='CAT', word_level=3, fragments='[[[true]],[[false]],[[true]]]', started_at=clock_timestamp() where match_id=(game->>'match_id')::uuid;

  response := public.get_game_round((game->>'match_id')::uuid);
  if response->>'answer' is not null or response ? 'fragments' then raise exception 'secret answer or future fragments exposed'; end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', other, 'session_id', so, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', other::text, true);
  if public.game_action((game->>'match_id')::uuid, 0, 'raise', null)->>'error' <> 'forbidden' then raise exception 'outsider action allowed'; end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', bob, 'session_id', sb, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', bob::text, true);
  response := public.game_action((game->>'match_id')::uuid, 0, 'raise', null);
  if (response->>'version')::integer <> 1 then raise exception 'queue version wrong'; end if;
  if public.game_action((game->>'match_id')::uuid, null, 'answer', 'CAT')->>'error' <> 'stale' then raise exception 'null version bypass'; end if;
  if public.game_action((game->>'match_id')::uuid, 0, 'answer', 'CAT')->>'error' <> 'stale' then raise exception 'stale version bypass'; end if;

  response := public.game_action((game->>'match_id')::uuid, 1, 'answer', 'wrong');
  if (select score from ngame_private.match_seats where match_id=(game->>'match_id')::uuid and user_id=bob) <> -1 then raise exception 'wrong score'; end if;
  if public.game_action((game->>'match_id')::uuid, 2, 'raise', null)->>'error' <> 'cooldown' then raise exception 'cooldown bypass'; end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', alice, 'session_id', sa, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', alice::text, true);
  perform public.game_action((game->>'match_id')::uuid, 2, 'raise', null);
  perform public.game_action((game->>'match_id')::uuid, 3, 'answer', 'cat');
  if (select score from ngame_private.match_seats where match_id=(game->>'match_id')::uuid and user_id=alice) <> 3 then raise exception 'correct score wrong'; end if;
  if (select phase from ngame_private.match_rounds where match_id=(game->>'match_id')::uuid) <> 'revealed' then raise exception 'not revealed'; end if;
  if public.get_game_round((game->>'match_id')::uuid)->>'answer' <> 'CAT' then raise exception 'reveal missing'; end if;
end $$;
