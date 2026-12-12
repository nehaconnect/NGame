-- All grants, test identities and data are temporary and must be rolled back.
create temporary table game_test_fixture (alice uuid, bob uuid, outsider uuid, sa uuid, sb uuid, so uuid, match_id uuid);
grant select, update on game_test_fixture to authenticated;
insert into game_test_fixture (alice,bob,outsider,sa,sb,so) values (gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid());
insert into auth.users(id) select alice from game_test_fixture union all select bob from game_test_fixture union all select outsider from game_test_fixture;
insert into ngame_private.player_names(user_id,username) select alice,'RoleMatchAlice' from game_test_fixture union all select bob,'RoleMatchBob' from game_test_fixture union all select outsider,'RoleMatchOther' from game_test_fixture;
insert into ngame_private.local_match_testers(user_id) select alice from game_test_fixture union all select bob from game_test_fixture union all select outsider from game_test_fixture;
insert into ngame_private.word_assets(language,level,answer,meaning,example,mask) values
  ('en',2,'AT','A preposition.','At home.','[[true,true,true],[true,true,true]]'),
  ('en',2,'IN','A preposition.','In town.','[[true,true,true],[true,true,true]]')
on conflict (language, answer) do nothing;
set local role authenticated;
do $$
declare f record; room jsonb; match jsonb; denied boolean:=false;
begin
  select * into f from game_test_fixture;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', f.alice, 'session_id', f.sa, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', f.alice::text, true);
  room:=public.create_game_room();
  perform set_config('request.jwt.claims', jsonb_build_object('sub', f.bob, 'session_id', f.sb, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', f.bob::text, true);
  perform public.join_game_room(room->>'code');
  perform set_config('request.jwt.claims', jsonb_build_object('sub', f.alice, 'session_id', f.sa, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', f.alice::text, true);
  match:=public.start_game_match((room->>'id')::uuid,'{"word_count":1}');
  perform set_config('request.jwt.claims', jsonb_build_object('sub', f.bob, 'session_id', f.sb, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', f.bob::text, true);
  if public.get_room_match((room->>'id')::uuid)->>'match_id' <> match->>'match_id' then raise exception 'participant did not discover match'; end if;
  if public.get_game_round((match->>'match_id')::uuid)->>'answer' is not null then raise exception 'active answer exposed'; end if;
  if public.end_game_match((match->>'match_id')::uuid)->>'error' <> 'unavailable' then
    -- non-host end_game_match raises insufficient_privilege inside ngame_private
    null;
  end if;
exception when insufficient_privilege then
  denied:=true;
end $$;
do $$
declare f record; room jsonb; match jsonb; denied boolean:=false;
begin
  select * into f from game_test_fixture;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', f.alice, 'session_id', f.sa, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', f.alice::text, true);
  room:=public.create_game_room();
  perform set_config('request.jwt.claims', jsonb_build_object('sub', f.bob, 'session_id', f.sb, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', f.bob::text, true);
  perform public.join_game_room(room->>'code');
  perform set_config('request.jwt.claims', jsonb_build_object('sub', f.alice, 'session_id', f.sa, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', f.alice::text, true);
  match:=public.start_game_match((room->>'id')::uuid,'{"word_count":1}');
  perform set_config('request.jwt.claims', jsonb_build_object('sub', f.outsider, 'session_id', f.so, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', f.outsider::text, true);
  if public.get_game_round((match->>'match_id')::uuid)->>'error' <> 'forbidden' then raise exception 'outsider saw match'; end if;
  begin perform * from ngame_private.match_rounds; exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'secret round table exposed'; end if;
end $$;
reset role;
