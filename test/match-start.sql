-- Run with the match-start draft in a rolled-back transaction.
do $$
declare alice uuid := gen_random_uuid(); bob uuid := gen_random_uuid(); outsider uuid := gen_random_uuid(); room jsonb; result jsonb; denied boolean := false; minimum_failed boolean := false;
begin
  insert into auth.users(id) values (alice), (bob), (outsider);
  perform set_config('request.jwt.claim.sub',alice::text,true);
  perform public.claim_username('StartAlice'); room := public.create_game_room();
  begin perform public.start_game_match((room->>'id')::uuid,'{}'); exception when others then minimum_failed := true; end;
  if not minimum_failed then raise exception 'one player match allowed'; end if;
  perform set_config('request.jwt.claim.sub',bob::text,true); perform public.claim_username('StartBob'); perform public.join_game_room(room->>'code');
  begin perform public.start_game_match((room->>'id')::uuid,'{}'); exception when insufficient_privilege then denied := true; end;
  if not denied then raise exception 'nonhost started match'; end if;
  perform set_config('request.jwt.claim.sub',alice::text,true);
  result := public.start_game_match((room->>'id')::uuid,'{}');
  if (result->>'countdown_until')::timestamptz < now() + interval '2 seconds' then raise exception 'countdown too short'; end if;
  if (select count(*) from ngame_private.match_seats where match_id = (result->>'match_id')::uuid) <> 2 then raise exception 'participant snapshot wrong'; end if;
  perform set_config('request.jwt.claim.sub',outsider::text,true); denied := false;
  begin perform public.get_game_match((result->>'match_id')::uuid); exception when insufficient_privilege then denied := true; end;
  if not denied then raise exception 'outsider viewed match'; end if;
  perform set_config('request.jwt.claim.sub',bob::text,true); denied := false;
  begin perform public.end_game_match((result->>'match_id')::uuid); exception when insufficient_privilege then denied := true; end;
  if not denied then raise exception 'nonhost ended match'; end if;
  perform set_config('request.jwt.claim.sub',alice::text,true);
  perform public.end_game_match((result->>'match_id')::uuid);
  if exists (select 1 from ngame_private.match_seats where match_id=(result->>'match_id')::uuid and active) then raise exception 'seats not released'; end if;
  if has_function_privilege('authenticated','public.start_game_match(uuid,jsonb)','execute') then raise exception 'draft unexpectedly exposed'; end if;
end $$;
