-- End-to-end verification for Level 1 support across languages, preferred input method,
-- get_my_rooms, kick_room_member, persistent notifications + respond_room_invitation,
-- and server-authoritative match_activity feed (never leaking incorrect guess text).
-- Run inside a rolled-back transaction.
do $$
declare
  alice uuid := gen_random_uuid();
  bob uuid := gen_random_uuid();
  carol uuid := gen_random_uuid();
  sa uuid := gen_random_uuid();
  sb uuid := gen_random_uuid();
  sc uuid := gen_random_uuid();
  room jsonb;
  inv_res jsonb;
  notif_res jsonb;
  resp jsonb;
  game jsonb;
  mid uuid;
  state jsonb;
  denied boolean := false;
begin
  insert into auth.users(id) values (alice), (bob), (carol);
  insert into ngame_private.local_match_testers(user_id) values (alice), (bob), (carol);

  -- Alice claims username, updates preferred_input_method, and creates a room
  perform set_config('request.jwt.claims', jsonb_build_object('sub', alice, 'session_id', sa, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  perform public.claim_username('ActAlice');
  if (public.update_my_profile('{"preferred_input_method":"glidewrite"}')->>'preferred_input_method') <> 'glidewrite' then
    raise exception 'preferred_input_method not persisted';
  end if;
  room := public.create_game_room();
  if jsonb_array_length(public.get_my_rooms()) <> 1 then
    raise exception 'get_my_rooms did not return created room';
  end if;

  -- Bob & Carol claim usernames
  perform set_config('request.jwt.claims', jsonb_build_object('sub', bob, 'session_id', sb, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  perform public.claim_username('ActBob');
  perform set_config('request.jwt.claims', jsonb_build_object('sub', carol, 'session_id', sc, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  perform public.claim_username('ActCarol');

  -- Alice invites Bob; Bob verifies notification exists and accepts via respond_room_invitation
  perform set_config('request.jwt.claims', jsonb_build_object('sub', alice, 'session_id', sa, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  inv_res := public.send_room_invitation((room->>'id')::uuid, 'ActBob');
  if not coalesce((inv_res->>'ok')::boolean, false) then raise exception 'invitation send failed'; end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', bob, 'session_id', sb, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  notif_res := public.get_my_notifications();
  if (notif_res->>'unread_count')::int < 1 then raise exception 'notification unread badge missing'; end if;
  if not exists (
    select 1 from jsonb_array_elements(notif_res->'items') i
    where i->>'type' = 'room_invite' and i->'meta'->>'invitation_status' = 'pending'
  ) then
    raise exception 'pending room_invite notification missing';
  end if;
  resp := public.respond_room_invitation((inv_res->>'invitation_id')::uuid, 'accept');
  if not coalesce((resp->>'ok')::boolean, false) or (resp->>'decision') <> 'accepted' then
    raise exception 'respond_room_invitation accept failed';
  end if;

  -- Non-host cannot kick; host can kick Carol after she joins, sending removal notification
  perform set_config('request.jwt.claims', jsonb_build_object('sub', carol, 'session_id', sc, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  perform public.join_game_room(room->>'code');
  begin
    perform public.kick_room_member((room->>'id')::uuid, 'ActBob');
  exception when insufficient_privilege then
    denied := true;
  end;
  if not denied then raise exception 'non-host was allowed to kick member'; end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', alice, 'session_id', sa, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  if not coalesce((public.kick_room_member((room->>'id')::uuid, 'ActCarol')->>'ok')::boolean, false) then
    raise exception 'host kick_room_member failed';
  end if;

  -- Level 1 word counts expose min_filled_cells and L1 exists across EN/ES/HI/KO
  if (select count(*) from jsonb_array_elements(public.get_available_word_counts()) w where (w->>'level')::int = 1 and (w->>'count')::int >= 12) <> 4 then
    raise exception 'expected Level 1 assets across all 4 languages';
  end if;

  -- Start Level 1 match in English
  game := public.start_game_match((room->>'id')::uuid, '{"word_count":3,"level":1,"language":"en","screen_count":5,"screen_seconds":2,"progression_mode":"auto","progression_interval":1}');
  mid := (game->>'match_id')::uuid;
  update ngame_private.matches set countdown_until = clock_timestamp() - interval '1 second' where id = mid;
  state := public.get_game_round(mid);
  if (state->>'level')::int <> 1 then raise exception 'L1 match did not start at level 1'; end if;

  -- Bob raises hand, submits wrong answer -> live activity emits 'ActBob''s answer is incorrect.' WITHOUT leaked wrong text
  perform set_config('request.jwt.claims', jsonb_build_object('sub', bob, 'session_id', sb, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  perform public.game_action(mid, (state->>'version')::int, 'raise', null);
  state := public.get_game_round(mid);
  perform public.game_action(mid, (state->>'version')::int, 'answer', 'WRONG_SECRET_TEST');
  state := public.get_game_round(mid);
  if state->'activity'->0->>'event_type' <> 'wrong_answer'
     or (state->'activity'->0->>'message') <> 'ActBob''s answer is incorrect.'
     or state::text like '%WRONG_SECRET_TEST%' then
    raise exception 'activity wrong_answer invalid or leaked guess text: %', state->'activity';
  end if;

  -- Host skips -> revealed; next_game_word triggers auto progression L1 -> L2 with level_changed activity
  perform set_config('request.jwt.claims', jsonb_build_object('sub', alice, 'session_id', sa, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  perform public.game_action(mid, (state->>'version')::int, 'skip', null);
  perform public.next_game_word(mid);
  state := public.get_game_round(mid);
  if state->>'phase' <> 'level_announce' or (state->>'level')::int <> 2 then
    raise exception 'L1 -> L2 auto progression failed';
  end if;

  -- End match early -> match_result notifications emitted to seats
  perform public.end_game_match(mid);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', bob, 'session_id', sb, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  notif_res := public.get_my_notifications();
  if not exists (select 1 from jsonb_array_elements(notif_res->'items') i where i->>'type' = 'match_result') then
    raise exception 'match_result notification missing after end_game_match';
  end if;

  -- Mark all read clears unread count
  perform public.mark_all_notifications_read();
  if (public.get_my_notifications()->>'unread_count')::int <> 0 then
    raise exception 'mark_all_notifications_read did not clear unread_count';
  end if;
end $$;
