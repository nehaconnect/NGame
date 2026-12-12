-- Transaction-rolled-back PostgreSQL integration tests for Building a Fence
-- Verifies:
-- 1. Room game_type isolation (wrong_game rejection on Mix & Match vs Building a Fence codes)
-- 2. Private solution secrecy (mid-match response leaves solution null, solution revealed only after ended)
-- 3. Atomic Finish validation, Finish spam rate limit, and ranking (#1 vs #2)
-- 4. Unanimous Hint Voting (0/2 -> 1/2 locked -> 2/2 unlocked -> 5 hints -> 2-minute cooldown -> fresh Cycle 2 reset)
-- 5. Solo completion recording and isolated Building a Fence profile statistics
begin;

do $$
declare
  u1 uuid := '11111111-1111-4111-8111-111111111101';
  u2 uuid := '11111111-1111-4111-8111-111111111102';
  room_fence jsonb;
  room_mm jsonb;
  wrong_join jsonb;
  start_res jsonb;
  m_id uuid;
  mid_state jsonb;
  puz_sol_h text;
  puz_sol_v text;
  bad_finish jsonb;
  spam_finish jsonb;
  good_1 jsonb;
  good_2 jsonb;
  h_idx int;
  hint_res jsonb;
  post_state jsonb;
  solo_res jsonb;
  prof_stats jsonb;
begin
  insert into auth.users (id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role)
  values
    (u1, 'fencetest1@example.com', 'hash', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated'),
    (u2, 'fencetest2@example.com', 'hash', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated')
  on conflict (id) do nothing;

  insert into ngame_private.player_names (user_id, username) values (u1, 'fence_alpha'), (u2, 'fence_beta') on conflict (user_id) do nothing;
  insert into ngame_private.local_match_testers (user_id) values (u1), (u2) on conflict (user_id) do nothing;

  perform set_config('request.jwt.claims', json_build_object('sub', u1::text, 'role', 'authenticated', 'is_anonymous', false)::text, true);

  room_mm := public.create_game_room();
  assert (room_mm->>'game_type') = 'mix_match', 'Expected mix_match room';

  room_fence := public.create_fence_room();
  assert (room_fence->>'game_type') = 'building_fence', 'Expected building_fence room';

  -- Solo completion test
  select solution_h, solution_v into puz_sol_h, puz_sol_v from ngame_private.fence_puzzles where id = 'beg-001';
  solo_res := public.record_fence_solo_completion(jsonb_build_object(
    'puzzle_id', 'beg-001',
    'elapsed_seconds', 42,
    'hints_used', 0,
    'incorrect_attempts', 1,
    'completed', true,
    'board_h', puz_sol_h,
    'board_v', puz_sol_v
  ));
  assert (solo_res->>'ok')::boolean = true, 'Solo completion should save cleanly';

  -- Wrong game guard
  wrong_join := public.join_game_room(room_mm->>'code', 'building_fence');
  assert (wrong_join->>'error') = 'wrong_game', 'Joining mix_match room with building_fence filter should return wrong_game';

  -- u2 joins fence room cleanly
  perform set_config('request.jwt.claims', json_build_object('sub', u2::text, 'role', 'authenticated', 'is_anonymous', false)::text, true);
  assert ((public.join_game_room(room_fence->>'code', 'building_fence'))->>'code') = (room_fence->>'code'), 'u2 join failed';

  -- u1 starts Building a Fence match on beg-001
  perform set_config('request.jwt.claims', json_build_object('sub', u1::text, 'role', 'authenticated', 'is_anonymous', false)::text, true);
  start_res := public.start_fence_match((room_fence->>'id')::uuid, jsonb_build_object('difficulty', 'beginner', 'puzzle_id', 'beg-001'));
  m_id := (start_res->>'match_id')::uuid;

  update ngame_private.fence_matches set phase = 'playing', countdown_until = clock_timestamp() - interval '5 seconds', started_at = clock_timestamp() - interval '5 seconds' where id = m_id;

  mid_state := public.get_fence_match(m_id, 'sess-u1');
  assert jsonb_typeof(mid_state->'solution') = 'null', 'Solution leaked mid-match!';
  assert (mid_state->'hints'->>'unlocked')::boolean = false, 'Hints should begin locked';

  -- u1 submits invalid fence -> kept solving, incorrect_attempts incremented, Finish spam check active
  bad_finish := public.submit_fence_finish(m_id, repeat('0', 30), repeat('0', 30), 'sess-u1');
  assert (bad_finish->>'accepted')::boolean = false, 'Invalid board should be rejected';
  assert (bad_finish->>'incorrect_attempts')::int = 1, 'Expected 1 incorrect attempt';

  spam_finish := public.submit_fence_finish(m_id, repeat('0', 30), repeat('0', 30), 'sess-u1');
  assert (spam_finish->>'rate_limited')::boolean = true, 'Rapid Finish spam should be rate-limited';

  -- Unanimous voting cycle: u1 votes (1/2 locked), u2 votes (2/2 unlocked!)
  assert ((public.vote_fence_hint(m_id, true, 'sess-u1'))->>'unlocked')::boolean = false, '1/2 vote must stay locked';
  perform set_config('request.jwt.claims', json_build_object('sub', u2::text, 'role', 'authenticated', 'is_anonymous', false)::text, true);
  assert ((public.vote_fence_hint(m_id, true, 'sess-u2'))->>'unlocked')::boolean = true, '2/2 unanimous vote must unlock';

  -- 5 shared hints -> 2-minute cooldown -> Cycle 2 reset
  for h_idx in 1..5 loop
    hint_res := public.use_fence_hint(m_id, 'sess-u2');
    assert (hint_res->>'hints_remaining')::int = (5 - h_idx), 'Remaining hint mismatch';
  end loop;
  assert hint_res->>'cooldown_until' is not null, 'Cooldown should start after 5th shared hint';

  update ngame_private.fence_matches set hint_cooldown_until = clock_timestamp() - interval '1 second' where id = m_id;
  mid_state := public.get_fence_match(m_id, 'sess-u2');
  assert (mid_state->'hints'->>'cycle')::int = 2, 'Expected hint cycle 2 after cooldown expiry';
  assert (mid_state->'hints'->>'unlocked')::boolean = false, 'Cycle 2 should reset to locked';
  assert (mid_state->'hints'->>'remaining')::int = 5, 'Cycle 2 should restore 5/5 allowance';

  -- Rank #1 (u2) then Rank #2 (u1 after cooldown rate limit window passes)
  good_1 := public.submit_fence_finish(m_id, puz_sol_h, puz_sol_v, 'sess-u2');
  assert (good_1->>'accepted')::boolean = true and (good_1->>'finish_rank')::int = 1, 'u2 valid finish should claim 1st place even after u1 failed earlier';

  update ngame_private.fence_match_players set last_attempt_at = clock_timestamp() - interval '3 seconds' where match_id = m_id and user_id = u1;
  perform set_config('request.jwt.claims', json_build_object('sub', u1::text, 'role', 'authenticated', 'is_anonymous', false)::text, true);
  good_2 := public.submit_fence_finish(m_id, puz_sol_h, puz_sol_v, 'sess-u1');
  assert (good_2->>'accepted')::boolean = true and (good_2->>'finish_rank')::int = 2, 'u1 valid finish should claim 2nd place';

  post_state := public.get_fence_match(m_id, 'sess-u1');
  assert (post_state->>'phase') = 'ended', 'Match should auto-end once all solving players finish';
  assert (post_state->'solution'->>'h') = puz_sol_h, 'Solution review should unlock after match ends';

  prof_stats := public.get_fence_profile_stats();
  assert (prof_stats->>'solo_completed')::int >= 1, 'Expected solo completion stat >= 1';
  assert (prof_stats->>'multiplayer_played')::int >= 1, 'Expected multiplayer stat >= 1';
end $$;

rollback;
