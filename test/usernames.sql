-- Execute after the username migration in a transaction; always roll back.
do $$
declare alice uuid := gen_random_uuid(); bob uuid := gen_random_uuid(); result jsonb; denied boolean := false;
begin
  insert into auth.users (id) values (alice), (bob);
  perform set_config('request.jwt.claim.sub', alice::text, true);
  result := public.claim_username('Player_One');
  if result->>'username' <> 'Player_One' then raise exception 'claim failed'; end if;
  result := public.claim_username('NewName');
  if result->>'username' <> 'Player_One' then raise exception 'username changed'; end if;
  perform set_config('request.jwt.claim.sub', bob::text, true);
  if public.claim_username('player_one')->>'error' <> 'unavailable' then raise exception 'case-insensitive uniqueness failed'; end if;
  if public.claim_username('x!')->>'error' <> 'invalid' then raise exception 'invalid name accepted'; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', bob::text, 'role', 'authenticated', 'is_anonymous', true)::text, true);
  begin perform public.claim_username('Guest123'); exception when insufficient_privilege then denied := true; end;
  if not denied then raise exception 'anonymous name claim succeeded'; end if;
end $$;
