-- Run after 20261212010000_match_lifecycle_and_features inside a transaction that will be rolled back.
do $$
declare alice uuid:=gen_random_uuid(); bob uuid:=gen_random_uuid(); sa uuid:=gen_random_uuid(); sb uuid:=gen_random_uuid(); room jsonb; game jsonb; mid uuid; rejected boolean:=false;
begin
  insert into auth.users(id) values(alice),(bob);
  insert into ngame_private.local_match_testers(user_id) values(alice),(bob);
  insert into ngame_private.word_assets(language,level,answer,meaning,example,mask) values
    ('en',2,'AT','A preposition.','At home.','[[true,true,true],[true,true,true]]'),
    ('en',2,'IN','A preposition.','In town.','[[true,true,true],[true,true,true]]')
  on conflict (language, answer) do nothing;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', alice, 'session_id', sa, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub',alice::text,true); perform public.claim_username('MaintenanceAlice'); room:=public.create_game_room();
  perform set_config('request.jwt.claims', jsonb_build_object('sub', bob, 'session_id', sb, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub',bob::text,true); perform public.claim_username('MaintenanceBob'); perform public.join_game_room(room->>'code');
  perform set_config('request.jwt.claims', jsonb_build_object('sub', alice, 'session_id', sa, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub',alice::text,true); game:=public.start_game_match((room->>'id')::uuid,'{"word_count":1}'); mid:=(game->>'match_id')::uuid;
  update ngame_private.match_seats set last_seen=clock_timestamp()-interval '6 minutes',score=3 where match_id=mid;
  perform ngame_private.sweep_due_matches();
  if (select end_reason from ngame_private.matches where id=mid)<>'abandoned' then raise exception 'abandonment not recorded'; end if;
  if exists(select 1 from ngame_private.match_seats where match_id=mid and (active or score<>3)) then raise exception 'seat or score incorrect'; end if;
  begin perform ngame_private.sweep_due_matches(101); exception when others then rejected:=true; end;
  if not rejected then raise exception 'unbounded batch allowed'; end if;
end $$;
