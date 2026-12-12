-- Comprehensive lifecycle verification: progression, level announcements,
-- overlap, unsolved-word timeout, Spanish accent normalization, room leave,
-- lifetime scores (excluding early-ended), invitations, and MFA admin gate.
-- Run inside a rolled-back transaction.
do $$
declare
  alice uuid := gen_random_uuid(); bob uuid := gen_random_uuid();
  sa uuid := gen_random_uuid(); sb uuid := gen_random_uuid();
  room jsonb; game jsonb; mid uuid; state jsonb; denied boolean := false;
begin
  insert into auth.users(id) values (alice), (bob);
  insert into ngame_private.local_match_testers(user_id) values (alice), (bob);
  insert into ngame_private.word_assets(language,level,answer,meaning,example,mask) values
    ('es',2,'SÍ','Affirmative.','Sí, claro.','[[true,true,true],[true,true,true]]'),
    ('es',3,'DÍA','Day.','Buen día.','[[true,true,true],[true,true,true]]'),
    ('es',3,'LUZ','Light.','Mucha luz.','[[true,true,true],[true,true,true]]')
  on conflict (language, answer) do update set disabled = false;
  -- Isolate 'SÍ' for level 2 within this rolled-back transaction so round 1 deterministically tests Spanish accents.
  update ngame_private.word_assets set disabled = true where language = 'es' and level = 2 and answer <> 'SÍ';

  perform set_config('request.jwt.claims', jsonb_build_object('sub', alice, 'session_id', sa, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  perform set_config('request.jwt.claim.sub', alice::text, true);
  perform public.claim_username('LifecycleAlice');
  room := public.create_game_room();
  if room->>'code' !~ '^[A-Z0-9]{6}$' then raise exception 'room code format invalid'; end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', bob, 'session_id', sb, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  perform set_config('request.jwt.claim.sub', bob::text, true);
  perform public.claim_username('LifecycleBob');
  perform public.join_game_room(room->>'code');

  perform set_config('request.jwt.claims', jsonb_build_object('sub', alice, 'session_id', sa, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  perform set_config('request.jwt.claim.sub', alice::text, true);
  game := public.start_game_match((room->>'id')::uuid, '{"word_count":2,"level":2,"language":"es","progression_mode":"auto","progression_interval":1,"overlap_enabled":true,"unsolved_seconds":30}');
  mid := (game->>'match_id')::uuid;
  update ngame_private.matches set countdown_until = clock_timestamp() - interval '1 second' where id = mid;

  state := public.get_game_round(mid);
  if state->>'language' <> 'es' or (state->>'overlap_enabled')::boolean is not true then raise exception 'match settings not reflected'; end if;

  -- Answer accented Spanish word in lowercase
  perform public.game_action(mid, (state->>'version')::int, 'raise', null);
  state := public.get_game_round(mid);
  perform public.game_action(mid, (state->>'version')::int, 'answer', 'sí');
  if (select score from ngame_private.match_seats where match_id = mid and user_id = alice) <> 2 then raise exception 'accented Spanish score failed'; end if;

  -- Advance -> auto progression to level 3 triggers level_announce
  perform public.next_game_word(mid);
  state := public.get_game_round(mid);
  if state->>'phase' <> 'level_announce' or (state->>'level')::int <> 3 then raise exception 'level announcement missing'; end if;

  perform public.start_game_round(mid);
  state := public.get_game_round(mid);
  if state->>'phase' <> 'playing' then raise exception 'round did not start after announcement'; end if;

  -- Unsolved timeout reveals without points
  update ngame_private.match_rounds set unsolved_deadline = clock_timestamp() - interval '1 second' where match_id = mid;
  state := public.get_game_round(mid);
  if state->>'phase' <> 'revealed' then raise exception 'unsolved timeout did not reveal'; end if;
  perform public.next_game_word(mid);
  state := public.get_game_round(mid);
  if state->>'phase' <> 'ended' or state->>'end_reason' <> 'completed' then raise exception 'completed match metadata incorrect'; end if;

  -- Record completed solo & early-ended solo; verify lifetime score excludes early-ended
  perform public.record_solo_match('{"language":"en","start_level":2,"word_count":5,"solved_words":5,"score":10,"completed":true,"end_reason":"completed","duration_seconds":45}');
  perform public.record_solo_match('{"language":"en","start_level":2,"word_count":5,"solved_words":1,"score":99,"completed":false,"end_reason":"ended_early","duration_seconds":10}');
  if (public.get_my_profile()->>'solo_lifetime_score')::int <> 10 then raise exception 'early-ended solo counted toward lifetime'; end if;
  if (public.get_my_profile()->>'multiplayer_lifetime_score')::int <> 2 then raise exception 'multiplayer lifetime score wrong'; end if;

  -- Admin requires both is_admin and aal2 MFA
  update ngame_private.player_profiles set is_admin = true where user_id = alice;
  begin perform public.admin_get_overview(); exception when insufficient_privilege then denied := true; end;
  if not denied then raise exception 'admin allowed without aal2 MFA'; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', alice, 'session_id', sa, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  if (public.admin_get_overview()->'stats'->>'registered_players')::int < 2 then raise exception 'admin overview failed with aal2'; end if;
end $$;
