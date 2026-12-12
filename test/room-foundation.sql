-- Run after the room migration inside a transaction that will be rolled back.
do $$
declare
  alice uuid := gen_random_uuid();
  bob uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  room jsonb;
  joined jsonb;
  denied boolean := false;
begin
  insert into auth.users (id) values (alice), (bob), (outsider);
  perform set_config('request.jwt.claim.sub', alice::text, true);
  perform public.claim_username('FoundationAlice');
  room := public.create_game_room();
  if (room->>'host_id')::uuid <> alice then raise exception 'host mismatch'; end if;
  for attempt in 1..4 loop
    if public.create_game_room() ? 'error' then raise exception 'valid create blocked'; end if;
  end loop;
  if public.create_game_room()->>'error' <> 'unavailable' then raise exception 'creation limit bypassed'; end if;
  perform set_config('request.jwt.claim.sub', outsider::text, true);
  perform public.claim_username('FoundationOther');
  begin
    perform public.get_game_room((room->>'id')::uuid);
  exception when insufficient_privilege then denied := true;
  end;
  if not denied then raise exception 'nonmember could read room'; end if;
  perform set_config('request.jwt.claim.sub', bob::text, true);
  perform public.claim_username('FoundationBob');
  joined := public.join_game_room(room->>'code');
  if joined->>'id' <> room->>'id' then raise exception 'joined wrong room'; end if;
  if jsonb_array_length(public.get_game_room((room->>'id')::uuid)->'members') <> 2 then raise exception 'membership incorrect'; end if;
  perform set_config('request.jwt.claim.sub', outsider::text, true);
  for attempt in 1..10 loop
    if public.join_game_room('NOPE00')->>'error' <> 'unavailable' then raise exception 'invalid code accepted'; end if;
  end loop;
  if public.join_game_room(room->>'code')->>'error' <> 'unavailable' then raise exception 'rate limit bypassed'; end if;
  if (select attempts from ngame_private.join_limits where user_id = outsider) <> 11 then raise exception 'attempt count did not persist'; end if;
  if has_function_privilege('anon', 'public.create_game_room()', 'execute') or not has_function_privilege('authenticated', 'public.create_game_room()', 'execute') then
    raise exception 'incorrect function grants';
  end if;
end $$;
