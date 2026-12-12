-- Execute after the draft migration inside a transaction, then roll back.
-- Grants are deliberately temporary and do not enable the live functions.
create temporary table room_test_fixture (alice uuid, bob uuid, outsider uuid, room jsonb);
grant select, update on room_test_fixture to authenticated;
insert into room_test_fixture (alice, bob, outsider) values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid());
insert into auth.users (id) select alice from room_test_fixture union all select bob from room_test_fixture union all select outsider from room_test_fixture;
insert into ngame_private.player_names (user_id, username)
  select alice, 'RoleRoomAlice' from room_test_fixture
  union all select bob, 'RoleRoomBob' from room_test_fixture
  union all select outsider, 'RoleRoomOther' from room_test_fixture;
grant execute on function public.create_game_room(), public.join_game_room(text), public.get_game_room(uuid) to authenticated;
set local role authenticated;
do $$
declare f record; created jsonb; denied boolean := false;
begin
  select * into f from room_test_fixture;
  perform set_config('request.jwt.claim.sub', f.alice::text, true);
  created := public.create_game_room();
  update room_test_fixture set room = created;
  perform set_config('request.jwt.claim.sub', f.outsider::text, true);
  begin
    perform public.get_game_room((created->>'id')::uuid);
  exception when insufficient_privilege then denied := true;
  end;
  if not denied then raise exception 'nonmember accessed a private room'; end if;
  denied := false;
  begin
    perform * from ngame_private.rooms;
  exception when insufficient_privilege then denied := true;
  end;
  if not denied then raise exception 'private room table is directly accessible'; end if;
  denied := false;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', f.outsider::text, 'role', 'authenticated', 'is_anonymous', true)::text, true);
  begin
    perform public.create_game_room();
  exception when insufficient_privilege then denied := true;
  end;
  if not denied then raise exception 'anonymous account created a multiplayer room'; end if;
  perform set_config('request.jwt.claims', '{}', true);
  perform set_config('request.jwt.claim.sub', f.bob::text, true);
  if public.join_game_room(created->>'code')->>'id' <> created->>'id' then raise exception 'valid member could not join'; end if;
  if jsonb_array_length(public.get_game_room((created->>'id')::uuid)->'members') <> 2 then raise exception 'member list incorrect'; end if;
end $$;
reset role;
