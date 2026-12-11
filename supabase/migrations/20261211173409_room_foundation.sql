-- Room storage is not exposed through the Data API. Room operations are
-- authenticated; game actions and production hardening remain incomplete.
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
create table ngame_private.join_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_started timestamptz not null default now(),
  attempts integer not null default 0
);
create table ngame_private.create_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_started timestamptz not null default now(),
  attempts integer not null default 0
);
alter table ngame_private.rooms enable row level security;
alter table ngame_private.room_members enable row level security;
alter table ngame_private.join_limits enable row level security;
alter table ngame_private.create_limits enable row level security;
revoke all on all tables in schema ngame_private from public, anon, authenticated;

create function public.create_game_room() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); created ngame_private.rooms; tries integer := 0; attempt_count integer;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'Authentication required' using errcode = '42501'; end if;
  insert into ngame_private.create_limits(user_id, window_started, attempts) values (actor, now(), 1)
  on conflict (user_id) do update set
    attempts = case when ngame_private.create_limits.window_started <= now() - interval '1 hour' then 1 else ngame_private.create_limits.attempts + 1 end,
    window_started = case when ngame_private.create_limits.window_started <= now() - interval '1 hour' then now() else ngame_private.create_limits.window_started end
  returning attempts into attempt_count;
  if attempt_count > 5 then return jsonb_build_object('error', 'unavailable'); end if;
  loop
    begin
      insert into ngame_private.rooms(host_id) values (actor) returning * into created;
      exit;
    exception when unique_violation then
      tries := tries + 1;
      if tries >= 5 then raise exception 'Room creation temporarily unavailable'; end if;
    end;
  end loop;
  insert into ngame_private.room_members(room_id, user_id) values (created.id, actor);
  return jsonb_build_object('id', created.id, 'code', created.code, 'host_id', created.host_id);
end $$;

create function public.join_game_room(room_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); found_room ngame_private.rooms; member_count integer; attempt_count integer;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'Authentication required' using errcode = '42501'; end if;
  -- Return errors rather than raising after counting: an exception would roll
  -- back the counter and silently defeat the limit.
  insert into ngame_private.join_limits(user_id, window_started, attempts) values (actor, now(), 1)
  on conflict (user_id) do update set
    attempts = case when ngame_private.join_limits.window_started <= now() - interval '1 minute' then 1 else ngame_private.join_limits.attempts + 1 end,
    window_started = case when ngame_private.join_limits.window_started <= now() - interval '1 minute' then now() else ngame_private.join_limits.window_started end
  returning attempts into attempt_count;
  if attempt_count > 10 then return jsonb_build_object('error', 'unavailable'); end if;
  select * into found_room from ngame_private.rooms where code = upper(trim(room_code)) and expires_at > now() for update;
  if not found then return jsonb_build_object('error', 'unavailable'); end if;
  select count(*) into member_count from ngame_private.room_members where room_id = found_room.id;
  if member_count >= 12 and not exists (select 1 from ngame_private.room_members where room_id = found_room.id and user_id = actor) then
    return jsonb_build_object('error', 'unavailable');
  end if;
  insert into ngame_private.room_members(room_id, user_id) values (found_room.id, actor) on conflict do nothing;
  return jsonb_build_object('id', found_room.id, 'code', found_room.code, 'host_id', found_room.host_id);
end $$;

create function public.get_game_room(room_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); result jsonb;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) or not exists (select 1 from ngame_private.room_members m where m.room_id = get_game_room.room_id and m.user_id = actor) then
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
grant execute on function public.create_game_room() to authenticated;
grant execute on function public.join_game_room(text) to authenticated;
grant execute on function public.get_game_room(uuid) to authenticated;
