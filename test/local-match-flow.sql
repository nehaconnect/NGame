-- Execute after local_match_test_gate inside a transaction, then roll back.
create temporary table local_game_fixture(alice uuid,bob uuid,outsider uuid,session_a uuid,session_b uuid);
grant select on local_game_fixture to authenticated;
insert into local_game_fixture values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid());
insert into auth.users(id) select alice from local_game_fixture union all select bob from local_game_fixture union all select outsider from local_game_fixture;
insert into ngame_private.player_names(user_id,username) select alice,'LocalGameAlice' from local_game_fixture union all select bob,'LocalGameBob' from local_game_fixture union all select outsider,'LocalGameOther' from local_game_fixture;
insert into ngame_private.local_match_testers(user_id) select alice from local_game_fixture union all select bob from local_game_fixture;
insert into ngame_private.word_assets(language,level,answer,meaning,example,mask) values
 ('en',7,'TESTONE','Test fixture.','Test fixture.','[[true,true,true],[true,true,true]]')
on conflict (language, answer) do update set disabled = false;
-- Temporarily isolate TESTONE in this rolled-back transaction so start_game_match selects it deterministically.
update ngame_private.word_assets set disabled = true where language = 'en' and level = 7 and answer <> 'TESTONE';
set local role authenticated;
do $$
declare f record; room jsonb; match jsonb; mid uuid; view_a jsonb; view_b jsonb; result jsonb; denied boolean:=false;
begin
  select * into f from local_game_fixture;
  perform set_config('request.jwt.claim.sub',f.alice::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.alice,'session_id',f.session_a,'role','authenticated')::text,true);
  room:=public.create_game_room();
  perform set_config('request.jwt.claim.sub',f.bob::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.bob,'session_id',f.session_b,'role','authenticated')::text,true);
  perform public.join_game_room(room->>'code');
  perform set_config('request.jwt.claim.sub',f.alice::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.alice,'session_id',f.session_a,'role','authenticated')::text,true);
  match:=public.start_game_match((room->>'id')::uuid,'{"word_count":1,"level":7}'); mid:=(match->>'match_id')::uuid;
  perform set_config('request.jwt.claim.sub',f.outsider::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.outsider,'session_id',gen_random_uuid(),'role','authenticated')::text,true);
  begin perform public.get_game_round(mid); exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'non-tester accessed match'; end if;
  perform pg_sleep(3.2);
  perform set_config('request.jwt.claim.sub',f.bob::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.bob,'session_id',f.session_b,'role','authenticated')::text,true);
  view_b:=public.get_game_round(mid);
  if view_b->>'phase'<>'playing' or view_b->>'answer' is not null or view_b ? 'fragments' then raise exception 'round view leaked or unavailable'; end if;
  result:=public.game_action(mid,(view_b->>'version')::int,'raise',null);
  perform set_config('request.jwt.claim.sub',f.alice::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.alice,'session_id',f.session_a,'role','authenticated')::text,true);
  view_a:=public.get_game_round(mid);
  if view_a->>'slide'<>view_b->>'slide' or view_a->'fragment'<>view_b->'fragment' then raise exception 'fragment not synchronized'; end if;
  perform public.game_action(mid,(view_a->>'version')::int,'raise',null);
  perform set_config('request.jwt.claim.sub',f.bob::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.bob,'session_id',f.session_b,'role','authenticated')::text,true);
  view_b:=public.get_game_round(mid);
  perform public.game_action(mid,(view_b->>'version')::int,'answer','WRONG');
  perform set_config('request.jwt.claim.sub',f.alice::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.alice,'session_id',f.session_a,'role','authenticated')::text,true);
  view_a:=public.get_game_round(mid);
  -- Both test-only fixtures deliberately use the same known answer.
  result:=public.game_action(mid,(view_a->>'version')::int,'answer','TESTONE');
  view_a:=public.get_game_round(mid);
  if view_a->>'phase'<>'revealed' then raise exception 'correct answer was not revealed'; end if;
  perform public.next_game_word(mid);
  view_a:=public.get_game_round(mid);
  if view_a->>'phase'<>'ended' or view_a->>'winner'<>'LocalGameAlice' then raise exception 'result incorrect'; end if;
end $$;
reset role;
