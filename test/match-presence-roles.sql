-- Run after 20261212010000_match_lifecycle_and_features in a transaction that must be rolled back.
create temporary table presence_fixture(alice uuid,bob uuid,session1 uuid,session2 uuid);
grant select on presence_fixture to authenticated;
insert into presence_fixture values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid());
insert into auth.users(id) select alice from presence_fixture union all select bob from presence_fixture;
insert into ngame_private.player_names(user_id,username) select alice,'PresenceRoleAlice' from presence_fixture union all select bob,'PresenceRoleBob' from presence_fixture;
insert into ngame_private.local_match_testers(user_id) select alice from presence_fixture union all select bob from presence_fixture;
insert into ngame_private.word_assets(language,level,answer,meaning,example,mask) values
  ('en',2,'AT','A preposition.','At home.','[[true,true,true],[true,true,true]]'),
  ('en',2,'IN','A preposition.','In town.','[[true,true,true],[true,true,true]]')
on conflict (language, answer) do nothing;
set local role authenticated;
do $$
declare f record; room jsonb; game jsonb; mid uuid; denied boolean:=false;
begin
  select * into f from presence_fixture;
  perform set_config('request.jwt.claim.sub',f.alice::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.alice,'session_id',f.session1,'role','authenticated')::text,true);
  room:=public.create_game_room();
  perform set_config('request.jwt.claim.sub',f.bob::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.bob,'session_id',gen_random_uuid(),'role','authenticated')::text,true);
  perform public.join_game_room(room->>'code');
  perform set_config('request.jwt.claim.sub',f.alice::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.alice,'session_id',f.session1,'role','authenticated')::text,true);
  game:=public.start_game_match((room->>'id')::uuid,'{"word_count":1}'); mid:=(game->>'match_id')::uuid;
  if public.get_game_round(mid) ? 'error' then raise exception 'first session could not claim seat'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.alice,'session_id',f.session2,'role','authenticated')::text,true);
  if public.get_game_round(mid)->>'error'<>'seat_in_use' then raise exception 'second session bypassed seat'; end if;
  if (public.transfer_game_seat(mid)->>'ok')::boolean is not true then raise exception 'transfer failed'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.alice,'session_id',f.session1,'role','authenticated')::text,true);
  if public.game_action(mid,0,'raise',null)->>'error'<>'seat_in_use' then raise exception 'old session retained action'; end if;
  begin perform * from ngame_private.match_rounds; exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'private answers accessible'; end if;
end $$;
reset role;
