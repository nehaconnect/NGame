-- Room storage is not exposed through the Data API. These functions are a
-- first implementation and must pass integration/security review before use.
create schema if not exists ngame_private;
revoke all on schema ngame_private from public, anon, authenticated;

create table ngame_private.rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6)),
  host_id uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours')
);

create table ngame_private.room_members (
  room_id uuid not null references ngame_private.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id),
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
alter table ngame_private.rooms enable row level security;
alter table ngame_private.room_members enable row level security;
revoke all on all tables in schema ngame_private from public, anon, authenticated;

create function public.create_game_room() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); created ngame_private.rooms;
begin
  if actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  insert into ngame_private.rooms(host_id) values (actor) returning * into created;
  insert into ngame_private.room_members(room_id, user_id) values (created.id, actor);
  return jsonb_build_object('id', created.id, 'code', created.code, 'host_id', created.host_id);
end $$;

create function public.join_game_room(room_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); found_room ngame_private.rooms; member_count integer;
begin
  if actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into found_room from ngame_private.rooms where code = upper(trim(room_code)) and expires_at > now() for update;
  if not found then raise exception 'Room unavailable'; end if;
  select count(*) into member_count from ngame_private.room_members where room_id = found_room.id;
  if member_count >= 12 and not exists (select 1 from ngame_private.room_members where room_id = found_room.id and user_id = actor) then
    raise exception 'Room unavailable';
  end if;
  insert into ngame_private.room_members(room_id, user_id) values (found_room.id, actor) on conflict do nothing;
  return jsonb_build_object('id', found_room.id, 'code', found_room.code, 'host_id', found_room.host_id);
end $$;

create function public.get_game_room(room_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); result jsonb;
begin
  if actor is null or not exists (select 1 from ngame_private.room_members m where m.room_id = get_game_room.room_id and m.user_id = actor) then
    raise exception 'Room unavailable' using errcode = '42501';
  end if;
  select jsonb_build_object('id', r.id, 'code', r.code, 'host_id', r.host_id,
    'members', coalesce((select jsonb_agg(m.user_id order by m.joined_at) from ngame_private.room_members m where m.room_id = r.id), '[]'::jsonb))
    into result from ngame_private.rooms r where r.id = get_game_room.room_id and r.expires_at > now();
  if result is null then raise exception 'Room unavailable'; end if;
  return result;
end $$;

revoke all on function public.create_game_room() from public, anon, authenticated;
revoke all on function public.join_game_room(text) from public, anon, authenticated;
revoke all on function public.get_game_room(uuid) from public, anon, authenticated;
-- Grants intentionally omitted until rate limiting and integration tests exist.
