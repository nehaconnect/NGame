-- Execute after the username-room migration inside a rolled-back transaction.
do $$
declare alice uuid := gen_random_uuid(); bob uuid := gen_random_uuid(); result jsonb; denied boolean := false;
begin
  insert into auth.users(id) values (alice), (bob);
  perform set_config('request.jwt.claim.sub', alice::text, true);
  begin perform public.create_game_room(); exception when insufficient_privilege then denied := true; end;
  if not denied then raise exception 'unnamed account created a room'; end if;
  perform public.claim_username('RoomTestAlice');
  result := public.create_game_room();
  perform set_config('request.jwt.claim.sub', bob::text, true);
  denied := false;
  begin perform public.join_game_room(result->>'code'); exception when insufficient_privilege then denied := true; end;
  if not denied then raise exception 'unnamed account joined a room'; end if;
  perform public.claim_username('RoomTestBob');
  if public.join_game_room(result->>'code')->>'id' <> result->>'id' then raise exception 'named account could not join'; end if;
end $$;
