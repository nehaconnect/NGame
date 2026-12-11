-- Return member usernames without exposing private email addresses.
create or replace function ngame_private.get_game_room(room_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); result jsonb;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) or not exists
    (select 1 from ngame_private.room_members m where m.room_id = get_game_room.room_id and m.user_id = actor) then
    raise exception 'Room unavailable' using errcode = '42501';
  end if;
  select jsonb_build_object('id', r.id, 'code', r.code, 'host_id', r.host_id,
    'members', coalesce((select jsonb_agg(jsonb_build_object('username', n.username, 'is_host', m.user_id = r.host_id) order by m.joined_at, m.user_id)
      from ngame_private.room_members m join ngame_private.player_names n on n.user_id = m.user_id where m.room_id = r.id), '[]'::jsonb))
    into result from ngame_private.rooms r where r.id = get_game_room.room_id and r.expires_at > now();
  if result is null then raise exception 'Room unavailable'; end if;
  return result;
end $$;
revoke all on function ngame_private.get_game_room(uuid) from public, anon, authenticated;
