-- Keep privileged room implementation out of the exposed schema. Public wrappers
-- enforce onboarding; private functions retain their own membership checks.
alter function public.create_game_room() set schema ngame_private;
alter function public.join_game_room(text) set schema ngame_private;
alter function public.get_game_room(uuid) set schema ngame_private;
revoke all on function ngame_private.create_game_room() from public, anon, authenticated;
revoke all on function ngame_private.join_game_room(text) from public, anon, authenticated;
revoke all on function ngame_private.get_game_room(uuid) from public, anon, authenticated;

create function public.create_game_room() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) or not exists (select 1 from ngame_private.player_names where user_id = auth.uid()) then
    raise exception 'Username required' using errcode = '42501';
  end if;
  return ngame_private.create_game_room();
end $$;

create function public.join_game_room(room_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) or not exists (select 1 from ngame_private.player_names where user_id = auth.uid()) then
    raise exception 'Username required' using errcode = '42501';
  end if;
  return ngame_private.join_game_room(room_code);
end $$;

create function public.get_game_room(room_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) or not exists (select 1 from ngame_private.player_names where user_id = auth.uid()) then
    raise exception 'Username required' using errcode = '42501';
  end if;
  return ngame_private.get_game_room(room_id);
end $$;

revoke all on function public.create_game_room() from public, anon, authenticated;
revoke all on function public.join_game_room(text) from public, anon, authenticated;
revoke all on function public.get_game_room(uuid) from public, anon, authenticated;
grant execute on function public.create_game_room() to authenticated;
grant execute on function public.join_game_room(text) to authenticated;
grant execute on function public.get_game_room(uuid) to authenticated;
