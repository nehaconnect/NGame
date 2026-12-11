-- Execute with the roster migration in a transaction that will be rolled back.
do $$
declare alice uuid := gen_random_uuid(); bob uuid := gen_random_uuid(); outsider uuid := gen_random_uuid(); room jsonb; roster jsonb; denied boolean := false;
begin
  insert into auth.users(id) values (alice), (bob), (outsider);
  perform set_config('request.jwt.claim.sub', alice::text, true);
  perform public.claim_username('RosterAlice');
  room := public.create_game_room();
  perform set_config('request.jwt.claim.sub', bob::text, true);
  perform public.claim_username('RosterBob');
  perform public.join_game_room(room->>'code');
  roster := public.get_game_room((room->>'id')::uuid);
  if jsonb_array_length(roster->'members') <> 2 then raise exception 'roster count incorrect'; end if;
  if not (roster->'members' @> '[{"username":"RosterAlice","is_host":true}]'::jsonb) then raise exception 'host missing'; end if;
  if not (roster->'members' @> '[{"username":"RosterBob","is_host":false}]'::jsonb) then raise exception 'player missing'; end if;
  if roster::text like '%email%' then raise exception 'email present'; end if;
  perform set_config('request.jwt.claim.sub', outsider::text, true);
  perform public.claim_username('RosterOther');
  begin perform public.get_game_room((room->>'id')::uuid); exception when insufficient_privilege then denied := true; end;
  if not denied then raise exception 'nonmember accessed roster'; end if;
end $$;
