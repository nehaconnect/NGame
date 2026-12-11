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
  room := public.create_game_room();
  if (room->>'host_id')::uuid <> alice then raise exception 'host mismatch'; end if;
  perform set_config('request.jwt.claim.sub', outsider::text, true);
  begin
    perform public.get_game_room((room->>'id')::uuid);
  exception when insufficient_privilege then denied := true;
  end;
  if not denied then raise exception 'nonmember could read room'; end if;
  perform set_config('request.jwt.claim.sub', bob::text, true);
  joined := public.join_game_room(room->>'code');
  if joined->>'id' <> room->>'id' then raise exception 'joined wrong room'; end if;
  if jsonb_array_length(public.get_game_room((room->>'id')::uuid)->'members') <> 2 then raise exception 'membership incorrect'; end if;
  if has_function_privilege('anon', 'public.create_game_room()', 'execute') or has_function_privilege('authenticated', 'public.create_game_room()', 'execute') then
    raise exception 'draft function should not be callable';
  end if;
end $$;
